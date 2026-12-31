use serde::{Deserialize, Serialize};

use super::RecoveryMode;

/// Byte span in the original UTF-8 source string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextSpan {
    /// Inclusive start byte offset.
    pub start: u32,
    /// Exclusive end byte offset.
    pub end: u32,
}

impl TextSpan {
    /// Creates a span if the offsets are ordered.
    ///
    /// # Errors
    ///
    /// Returns [`IrError::InvalidSpan`] when `start > end`.
    pub const fn new(start: u32, end: u32) -> Result<Self, IrError> {
        if start > end {
            return Err(IrError::InvalidSpan { start, end });
        }

        Ok(Self { start, end })
    }

    /// Returns the span length in bytes.
    pub const fn len(self) -> u32 {
        self.end - self.start
    }

    /// Returns true when the span is empty.
    pub const fn is_empty(self) -> bool {
        self.start == self.end
    }
}

/// Parser-neutral representation of one source module.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SourceIr {
    /// Absolute or project-relative filename used for diagnostics/cache keys.
    pub filename: String,
    /// Full source span.
    pub source_span: TextSpan,
    /// JSX `sz` attributes found in source order.
    pub sz_attributes: Vec<SzAttributeIr>,
    /// Attributes left as written with a report: where each starts, and why.
    pub unsupported_sz_attributes: Vec<(u32, UnsupportedSzIr)>,
    /// Class/className attributes found in source order.
    pub class_attributes: Vec<ClassAttributeIr>,
    /// Classes extracted from static `dynamic({...})` calls.
    pub extracted_classes: Vec<String>,
    /// `szr`/`szv` calls whose argument could not be read at build time.
    #[serde(default)]
    pub site_fallbacks: Vec<SiteFallbackIr>,
    /// Proven-safe szr import retarget, when the whole-file proof held.
    #[serde(default)]
    pub szr_import_rewrite: Option<SzrImportRewriteIr>,
    /// szv precompile call-site splices.
    #[serde(default)]
    pub szv_replacements: Vec<SzvReplacementIr>,
    /// szv precompile table-constant insertions.
    #[serde(default)]
    pub szv_table_insertions: Vec<SzvTableInsertionIr>,
    /// Whether any splice emitted a `__szvPick` call.
    #[serde(default)]
    pub uses_szv_pick: bool,
    /// Whether any splice emitted a `__szvPick1` single-dimension call.
    pub uses_szv_pick1: bool,
    /// Style attributes found in source order.
    pub style_attributes: Vec<StyleAttributeIr>,
    /// Static `szRecover` attributes found in source order.
    pub recovery_attributes: Vec<RecoveryAttributeIr>,
    /// `szRecover` attributes that could not emit a token: the attribute's
    /// offset, and why.
    pub unsupported_recovery_attributes: Vec<(u32, UnsupportedRecoveryIr)>,
    /// JSX opening elements that contain csszyx-relevant static attributes.
    pub jsx_opening_elements: Vec<JsxOpeningElementIr>,
    /// JSX `szs` slot-map attributes found in source order.
    #[serde(default)]
    pub szs_attributes: Vec<SzsAttributeIr>,
    /// Diagnostics from `szs` attributes (host misuse / unsupported shapes).
    #[serde(default)]
    pub szs_diagnostics: Vec<SzsDiagnosticIr>,
    /// Static objects read out of `szv()` catalogs (base + each variant leaf)
    /// and static `szr()` arguments — recorded so the engine can run the same
    /// unknown/numeric key checks an `sz` prop gets. Keys keep their source
    /// offsets, so the diagnostics carry real line numbers.
    #[serde(default)]
    pub catalog_sz_objects: Vec<StaticSzObject>,
    /// Elements whose several `sz` attributes were folded into one.
    #[serde(default)]
    pub duplicate_sz_attributes: Vec<DuplicateSzAttributeIr>,
    /// Elements whose class name and `sz` stand on either side of a spread,
    /// so they stay two attributes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spread_split_classes: Vec<SpreadSplitClassIr>,
    /// Resolved objects omitted from emission but still requiring diagnostics.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub omitted_sz_objects: Vec<StaticSzObject>,
    /// Stand-alone keywords and group keys of one family in one `sz` object
    /// level where one side holds a runtime value, so the object's order cannot
    /// settle them at build time.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dynamic_group_conflicts: Vec<DynamicGroupConflictIr>,
    /// Variant keys of an `sz` object whose value only the runtime knows, in
    /// source order. Each one is handed to `_szPart` at runtime while the rest
    /// of its object compiles, so its classes are never collected.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deferred_variant_keys: Vec<DeferredVariantKeyIr>,
}

/// A variant key of an `sz` object whose value only the runtime knows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeferredVariantKeyIr {
    /// The sz keys from the object's top level down to this one, dot-joined
    /// (`md.hover`), as the diagnostic names it.
    pub path: String,
    /// Offset of the property that holds the runtime value.
    pub start: u32,
    /// Span of that value, which this report stands for.
    pub value_span: TextSpan,
}

/// A key of a stand-alone keyword family that takes a runtime value beside a
/// key of the other side of its family, in one `sz` object level.
///
/// The lowering settles a stand-alone keyword and its groups by the object's
/// order only for static values; a runtime value lowers to a conditional class
/// beside the other side's class, and Tailwind's stylesheet order then decides
/// which applies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DynamicGroupConflictIr {
    /// The key holding the runtime value.
    pub key: String,
    /// The key of the other side of its family.
    pub other: String,
    /// Span of the property holding the runtime value.
    pub span: TextSpan,
    /// Whether `key` is written before `other`.
    pub key_first: bool,
}

/// One compiled `szs` slot.
///
/// Holds the original key text, the lowered classes, and the value text the
/// rewrite emits (a JSON string for compiled objects, the original source
/// slice for kept class strings).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SzsSlotEntryIr {
    /// Original identifier key text.
    pub key: String,
    /// Space-separated lowered class names for this slot.
    pub class_name: String,
    /// Exact value text to emit in the rewritten attribute.
    pub emit_text: String,
}

/// One `szs` diagnostic and the attribute it is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SzsDiagnosticIr {
    /// Byte offset of the `szs` attribute.
    pub start: u32,
    /// Whether it is on a host element, where `szs` has no effect, rather
    /// than a slot map the build could not read.
    pub host_element: bool,
}

/// A `szs` slot-map attribute with every slot compiled.
///
/// The rewrite replaces the whole authoring attribute with
/// `szsc={{ slot: "classes" }}` — the string-typed read-side prop — so
/// re-runs are idempotent by construction (`szsc` is never collected here).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SzsAttributeIr {
    /// Full attribute span (`szs={{ ... }}`).
    pub attribute_span: TextSpan,
    /// Compiled slots in source order.
    pub entries: Vec<SzsSlotEntryIr>,
}

impl SourceIr {
    /// Creates an empty IR shell for a source module.
    pub const fn empty(filename: String, source_len: u32) -> Self {
        Self {
            filename,
            source_span: TextSpan {
                start: 0,
                end: source_len,
            },
            sz_attributes: Vec::new(),
            unsupported_sz_attributes: Vec::new(),
            class_attributes: Vec::new(),
            extracted_classes: Vec::new(),
            site_fallbacks: Vec::new(),
            szr_import_rewrite: None,
            szv_replacements: Vec::new(),
            szv_table_insertions: Vec::new(),
            uses_szv_pick: false,
            uses_szv_pick1: false,
            style_attributes: Vec::new(),
            recovery_attributes: Vec::new(),
            unsupported_recovery_attributes: Vec::new(),
            jsx_opening_elements: Vec::new(),
            szs_attributes: Vec::new(),
            szs_diagnostics: Vec::new(),
            catalog_sz_objects: Vec::new(),
            duplicate_sz_attributes: Vec::new(),
            spread_split_classes: Vec::new(),
            omitted_sz_objects: Vec::new(),
            dynamic_group_conflicts: Vec::new(),
            deferred_variant_keys: Vec::new(),
        }
    }

    /// Returns true when the parser found no csszyx-relevant JSX attributes.
    pub const fn is_noop(&self) -> bool {
        self.sz_attributes.is_empty()
            && self.unsupported_sz_attributes.is_empty()
            && self.class_attributes.is_empty()
            && self.recovery_attributes.is_empty()
            && self.unsupported_recovery_attributes.is_empty()
            && self.szs_attributes.is_empty()
            && self.szs_diagnostics.is_empty()
            && self.duplicate_sz_attributes.is_empty()
    }
}

/// JSX opening element with indices into source-level attribute collections.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JsxOpeningElementIr {
    /// Full opening-element span.
    pub opening_span: TextSpan,
    /// Parent JSX node index in [`SourceIr::jsx_opening_elements`].
    pub parent_element_index: Option<usize>,
    /// Whether this JSX node can receive hoisted style props.
    pub can_host_style: bool,
    /// Static `sz` attribute indices in [`SourceIr::sz_attributes`].
    pub sz_attribute_indices: Vec<usize>,
    /// Class/className attribute index in [`SourceIr::class_attributes`].
    pub class_attribute_index: Option<usize>,
    /// The class name beside each entry of `sz_attribute_indices`, when a
    /// spread splits the element into several: class names and `sz` merge only
    /// on the same side of a spread. Empty when the element has one side,
    /// which reads `class_attribute_index`. See [`JsxOpeningElementIr::sz_sides`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub side_class_indices: Vec<Option<usize>>,
    /// [`RewriteScope::OneSide`] on the copy the rewrite makes of one side
    /// of a split element. Never serialized.
    #[serde(skip)]
    pub rewrite_scope: RewriteScope,
    /// Style attribute index in [`SourceIr::style_attributes`].
    pub style_attribute_index: Option<usize>,
    /// Static `szRecover` attribute index in [`SourceIr::recovery_attributes`].
    pub recovery_attribute_index: Option<usize>,
    /// Whether the opening element already has `data-sz-recovery-token`.
    pub has_recovery_token_attribute: bool,
    /// Whether the opening element contains a JSX prop spread.
    #[serde(default)]
    pub has_spread_attribute: bool,
    /// Single object-literal spread whose style can safely absorb generated vars.
    #[serde(default)]
    pub safe_style_spread: Option<SafeStyleSpreadIr>,
    /// End offset of the last JSX attribute on the opening element.
    pub last_attribute_end: Option<u32>,
    /// String form of the JSX element name used by recovery tokens.
    pub element_name: String,
    /// Dynamic CSS custom properties hoisted from descendant `sz` attributes.
    pub hoisted_dynamic_css_vars: Vec<DynamicCssVarIr>,
}

/// What one rewrite of an element covers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum RewriteScope {
    /// The whole element: its style props are written here.
    #[default]
    Element,
    /// One side of an element a spread splits: the caller writes the
    /// element's style props once, for every side.
    OneSide,
}

impl JsxOpeningElementIr {
    /// A copy of this element to stand for one side of it, with no `sz` yet.
    ///
    /// The caller gives it one side's `sz` and class name at a time. Its
    /// per-side class list is cleared so [`Self::sz_sides`] reads the class it
    /// was given, not the element's first side, and its scope leaves the
    /// element's one `style` to the caller.
    #[must_use]
    pub fn empty_side(&self) -> Self {
        Self {
            sz_attribute_indices: Vec::with_capacity(1),
            side_class_indices: Vec::new(),
            rewrite_scope: RewriteScope::OneSide,
            ..self.clone()
        }
    }

    /// Each `sz` of the element with the class name it merges with: one pair
    /// on an element no spread splits, one per side otherwise.
    pub fn sz_sides(&self) -> impl Iterator<Item = (usize, Option<usize>)> + '_ {
        self.sz_attribute_indices
            .iter()
            .enumerate()
            .map(|(side, index)| {
                let class = if self.side_class_indices.is_empty() {
                    self.class_attribute_index
                } else {
                    self.side_class_indices[side]
                };
                (*index, class)
            })
    }
}

/// One JSX prop spread that can absorb compiler-generated style properties.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SafeStyleSpreadIr {
    /// Full `{...expression}` attribute span.
    pub attribute_span: TextSpan,
    /// Object or conditional-object shape carried by the spread.
    pub expression: SafeStyleSpreadExpressionIr,
}

/// Safe source shapes accepted for generated style injection.
///
/// The style goes in by edits at these spans only, never by rewriting the
/// spread's whole text: text inside the spread (an element, a `szr(…)` call)
/// can carry an edit of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SafeStyleSpreadExpressionIr {
    /// A direct object-literal spread.
    Object(SafeStyleSpreadObjectIr),
    /// `c ? a : b`.
    Conditional {
        /// Truthy branch.
        consequent: SafeStyleSpreadBranchIr,
        /// Falsy branch.
        alternate: SafeStyleSpreadBranchIr,
    },
    /// `c && a`, written as `c ? a : {style: {…}}`: a falsy `c` is a
    /// primitive, and JSX spreads a primitive as nothing.
    Guarded {
        /// The text between `c` and `a`: the `&&` and any space or comment.
        operator_span: TextSpan,
        /// The side `&&` spreads when `c` is truthy.
        consequent: SafeStyleSpreadBranchIr,
        /// The offset just after `a`, where the falsy side goes.
        end: u32,
    },
}

/// One side of a conditional prop spread.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SafeStyleSpreadBranchIr {
    /// An object literal.
    Object(SafeStyleSpreadObjectIr),
    /// A side that spreads no property, `null`, `undefined` or `false`, at
    /// the span of that word.
    Nothing(TextSpan),
}

/// Object-literal branch metadata needed for source-preserving style injection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SafeStyleSpreadObjectIr {
    /// Full object literal span, including braces.
    pub object_span: TextSpan,
    /// Whether the object already contains properties.
    pub has_properties: bool,
    /// Existing explicit style value, if present.
    pub style_value: Option<SafeStyleSpreadValueIr>,
}

/// Existing style value shape inside a safe prop-spread object.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SafeStyleSpreadValueIr {
    /// Object literal style value, with property-presence metadata.
    Object {
        /// Full object literal span.
        span: TextSpan,
        /// Whether it already contains properties.
        has_properties: bool,
    },
    /// Any other expression, preserved behind an object spread.
    Expression(TextSpan),
}

/// One szv precompile splice: a whole factory call and the string literal of
/// its static pick, or the text on one side of a dynamic call's argument.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SzvReplacementIr {
    /// Span being replaced.
    pub span: TextSpan,
    /// Replacement text.
    pub replacement: String,
}

/// One emitted table constant, appended after its factory's declaration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SzvTableInsertionIr {
    /// End offset of the factory's declaration statement.
    pub offset: u32,
    /// Full `const __szvT_F = {...};` statement text (leading newline included).
    pub text: String,
}

/// A proven-safe szr import to retarget at the slim core entry.
///
/// Present only when the whole-file proof held: the single unaliased
/// `import { szr }` clause, every direct `szr(...)` argument provably a
/// string or falsy, and the raw-text reference accounting exact. The
/// replacement is pre-quoted with the author's quote character so the
/// rewriter splices it verbatim.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SzrImportRewriteIr {
    /// Span of the import source literal, quotes included.
    pub span: TextSpan,
    /// Quoted replacement specifier.
    pub replacement: String,
}

/// A construct that could not be resolved at build time.
///
/// Carries the site because `szr(expr)`, `szv(config)` and a value inside an
/// `sz` fail the same way, but the consequence and the advice differ, so the
/// renderer needs to know which one it was.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SiteFallbackIr {
    /// Which construct hit the failure.
    pub site: SzFallbackSiteIr,
    /// Shape classification driving the matrix entry.
    pub kind: RuntimeFallbackKindIr,
    /// Kind-specific detail (callee name, identifier name, or node type).
    pub detail: String,
    /// Byte offset of the unresolved expression, for `line:column`.
    pub offset: u32,
    /// Disqualifying position inside an szv config, dot-joined, for the
    /// `SzvFactory` kind. Empty (and absent from the serialized IR) for every
    /// other kind, so existing IR snapshots keep their bytes.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub path: String,
}

/// Construct that produced a build-time-unresolvable diagnostic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SzFallbackSiteIr {
    /// `szr(<expr>)` — the literal argument could not be read.
    Szr,
    /// `szv(<config>)` — the variant config could not be read.
    Szv,
    /// A value inside an `sz` left to the runtime that the build could not read.
    Sz,
}

/// Matrix classification of a runtime-fallback sz expression (ADR 0011).
///
/// Mirrors the shared `SzFallbackKind` vocabulary. Recorded by the parser —
/// the only layer that still holds the AST — so the engine can render the
/// diagnostic later without re-parsing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RuntimeFallbackKindIr {
    /// A call to a bare name, which `detail` carries.
    Call,
    /// A call to anything else, such as a method; `detail` carries the last
    /// name of the callee. Kept apart from `Call` because that name says
    /// nothing about a binding of the file.
    MethodCall,
    /// A bare identifier; `detail` carries its name.
    Identifier,
    /// An expression rooted in an imported binding; `detail` carries the local
    /// name. Kept apart from `Identifier` because only this one means the
    /// build tried to read a module-level value and could not.
    Import,
    /// A member expression; `detail` is unused.
    Member,
    /// Anything else; `detail` carries the Babel-compatible node type name.
    Other,
    /// A call whose callee names an szv factory THIS parse saw and refused to
    /// precompile; `detail` carries the factory name and the accompanying
    /// `path` names the disqualifying position inside its config. Produced at
    /// both the szr site and the sz attribute: one cause reads as one message
    /// wherever the author put the call.
    SzvFactory,
    /// A string the value needs holds a lone UTF-16 surrogate, which has no
    /// text form to compile; `detail` is unused.
    LoneSurrogate,
}

/// Why an sz expression was left to the runtime, for the fallback matrix.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeFallbackDiagnosticIr {
    /// Shape classification driving the matrix entry.
    pub kind: RuntimeFallbackKindIr,
    /// Kind-specific detail (callee name, identifier name, or node type).
    pub detail: String,
    /// Disqualifying position inside an szv config, dot-joined, for the
    /// `SzvFactory` kind. Empty (and absent from the serialized IR) for every
    /// other kind, so existing IR snapshots keep their bytes.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub path: String,
}

/// Why a dynamic property was dropped before CSS-variable lowering.
///
/// The first three end the same way — no class, no variable — but they are not
/// the same message: one says the key is gone, another that the key is fine and
/// only this value shape cannot be expressed. The others are about one option
/// of a ternary, and the span is that option's.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum DroppedKeyReason {
    /// The key itself was removed from the sz API.
    #[default]
    RemovedKey,
    /// The key is supported, but Tailwind has no utility that reads a CSS
    /// custom property for it, so a runtime value cannot be lowered at all.
    NoVarForm,
    /// The key is removed boolean sugar written with a value the static
    /// collector cannot see: a ternary with a `true` branch, or a runtime
    /// value. Its message names the canonical `{ key: value }`.
    RemovedSugar,
    /// The key keeps its CSS variable, and one option of its ternary is an
    /// object with a member the build cannot read, which sets no variable.
    UnreadObject,
    /// The key keeps its CSS variable, and one option of a ternary the build
    /// does not follow sets none: it is absent, or an object.
    UnfollowedOption,
    /// Nothing is lost and nothing is reported: the option is an object with a
    /// class of its own on a key whose variable reports no object, so the
    /// variable gets `undefined` in its place.
    OwnClass,
}

/// Dynamic property dropped before CSS-variable lowering, with no static value
/// node to carry its diagnostic location.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DroppedSzKeyIr {
    /// Authoring key, as written.
    pub key: String,
    /// The source property, or the option a reason about one option names.
    pub span: TextSpan,
    /// Which drop this was.
    #[serde(default)]
    pub reason: DroppedKeyReason,
    /// The string literals the value can take (ternary branches included),
    /// read for an alias of a key whose values moved: its report names where
    /// each one went.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub literals: Vec<String>,
    /// Whether some branch of the value is not a literal.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub opaque: bool,
}

/// JSX `sz` attribute and its parser-normalized static object.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SzAttributeIr {
    /// Full attribute span, including the `sz` name.
    pub attribute_span: TextSpan,
    /// Expression/object span that should be replaced during rewrite.
    pub value_span: TextSpan,
    /// Static object extracted from the attribute.
    pub object: StaticSzObject,
    /// Static class string from `sz="..."` syntax.
    pub literal_class_name: Option<String>,
    /// The static object literal had no properties. The rewrite no longer
    /// reads this: every attribute that lowers to zero classes emits
    /// `className={undefined}`, literal or not. The parser still reports it
    /// and its tests pin it.
    pub rewrites_empty_class: bool,
    /// Static ternary forms, in source property order. One entry for the
    /// attribute-level `sz={cond ? A : B}` form, or one per property-level
    /// conditional (`p: cond ? 2 : undefined`) — several may coexist with
    /// static properties and runtime css vars in the same object. Rewriters
    /// emit a bare `className={cond ? "…" : "…"}` for a single companion-less
    /// entry, otherwise a template literal appending one `${cond ? "…" : "…"}`
    /// segment per entry after the static/var classes (matching the Babel
    /// engine's emission byte-for-byte). Empty when the attribute follows the
    /// regular static object/literal path.
    pub ternaries: Vec<StaticTernaryIr>,
    /// Statically compiled array parts. Conditional parts retain only the
    /// condition span; their object payload is lowered to a class string.
    pub array_parts: Vec<StaticArrayPartIr>,
    /// Runtime fallback marker — set when the sz expression contains shapes
    /// the static lowering layer cannot fully resolve at compile time but
    /// that the runtime `_sz(...)` helper still handles correctly (today:
    /// object literals with at least one conditional-expression spread).
    /// When set the rewriter emits `className={_sz(source[value_span])}`
    /// and the engine forces `metadata.uses_runtime = true` so downstream
    /// import injection picks the helper up. No classes are collected from
    /// these attributes because the runtime is the source of truth.
    pub runtime_fallback: bool,
    /// Set when the runtime fallback was forced specifically by a top-level
    /// object spread (`sz={{ ...x }}`) the static layer cannot resolve — as
    /// opposed to other runtime-fallback shapes (e.g. a dynamic value-object
    /// sub-field). Drives a build-log diagnostic so an unresolvable spread is
    /// not silently dropped in production. Defaults false for older IR.
    #[serde(default)]
    pub runtime_fallback_spread: bool,
    /// Static classes visible inside runtime-fallback shapes.
    pub candidate_classes: Vec<String>,
    /// Matrix classification for a runtime-fallback attribute, or `None` for
    /// statically handled attributes (and IR that predates the field).
    #[serde(default)]
    pub runtime_fallback_diagnostic: Option<RuntimeFallbackDiagnosticIr>,
    /// Dynamic object properties emitted through CSS custom properties.
    pub dynamic_css_vars: Vec<DynamicCssVarIr>,
    /// Dynamic properties dropped before CSS-variable lowering, each carrying
    /// the reason its report needs.
    #[serde(default)]
    pub dropped_dynamic_keys: Vec<DroppedSzKeyIr>,
    /// Spans of the element's other `sz` attributes, folded into this one by
    /// the parser so that every rewrite lane sees exactly one. The rewrite
    /// removes them; their content already lives in `object` or
    /// `array_parts`.
    #[serde(default)]
    pub folded_attribute_spans: Vec<TextSpan>,
}

/// An element that carried more than one `sz` attribute.
///
/// The parser merges them as if they were one array, so nothing is lost; the
/// record exists so the engine can say where it happened and how many there
/// were.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DuplicateSzAttributeIr {
    /// JSX tag name, as written.
    pub element_name: String,
    /// Span of the first `sz` attribute — where the merged one now sits.
    pub span: TextSpan,
    /// How many `sz` attributes the element carried.
    pub count: usize,
}

/// An element whose class names and `sz` stand on more than one side of a
/// spread.
///
/// The spread may carry a class name of its own, and in React, Preact, Solid
/// and Qwik an attribute written after a spread replaces what the spread set,
/// and one written before it is replaced. So each side merges on its own and
/// keeps its place, and the engine says that the earlier sides do not apply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpreadSplitClassIr {
    /// JSX tag name, as written.
    pub element_name: String,
    /// Span of the first class name or `sz` written.
    pub span: TextSpan,
    /// The class names written on the sides before the last one: a string
    /// value as written, an expression on one line.
    pub classes: Vec<String>,
    /// How many `sz` attributes those sides hold.
    pub sz_count: usize,
    /// Where the first of them sits among `classes`.
    pub sz_at: usize,
    /// The spread's text, when it is a plain name or member chain.
    pub spread: Option<String>,
    /// The items of the one `sz` array that would replace them, as code: each
    /// class value, the spread's class attribute.
    pub parts: Vec<String>,
}

/// Pre-lowered class lists for a static ternary `sz={cond ? A : B}` attribute.
///
/// The test span points at the conditional expression's `test` portion in the
/// original source so rewriters can splice the user's exact `cond` text back
/// into the emitted `className={…}` without re-parsing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StaticTernaryIr {
    /// Resolved source objects retained only for key/value diagnostics.
    /// Never contributes classes or changes the rewrite.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub resolved_objects: Vec<StaticSzObject>,
    /// Source span of the ternary `test` expression.
    pub test_span: TextSpan,
    /// Classes produced by lowering the consequent branch, in source order.
    pub consequent_classes: Vec<String>,
    /// Classes produced by lowering the alternate branch, in source order.
    pub alternate_classes: Vec<String>,
    /// Extra `test ? classes` arms sitting between the head and the alternate,
    /// for a chained conditional (`a ? X : b ? Y : Z`). Empty for the ordinary
    /// two-branch form, which is why it serializes away — older IR reads back
    /// unchanged.
    ///
    /// A chain is a CHOICE and the surrounding `Vec<StaticTernaryIr>` is a JOIN:
    /// two conditionals in one object both contribute classes, while a chain
    /// contributes exactly one branch. Modelling the arms here keeps that
    /// difference in the type rather than in a convention a later reader has to
    /// rediscover.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub chain_arms: Vec<StaticTernaryArmIr>,
    /// The sz key when this conditional is a boolean-only key carrying a
    /// runtime value, in which case `test_span` covers that value and the
    /// rewrite emits `__szBoolClass` instead of a `test ? … : …` expression:
    /// only a boolean may toggle the class, and the helper says so for
    /// anything else rather than styling the wrong property.
    #[serde(default)]
    pub bool_class_key: Option<String>,
}

/// One `test ? classes` arm of a chained conditional.
///
/// The test is only reached when every test before it was falsy, which the
/// emitted nesting preserves by keeping JavaScript's own short-circuit rather
/// than rebuilding the guard out of the earlier tests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StaticTernaryArmIr {
    /// Source span of this arm's `test` expression.
    pub test_span: TextSpan,
    /// Classes produced by lowering this arm's branch, in source order.
    pub classes: Vec<String>,
}

/// One item from an `sz={[...]}` later-wins composition.
///
/// Static and conditional items carry their pre-lowered classes; a dynamic
/// item carries only the source span of its expression, which the rewrite
/// wraps in `_szPart(...)` so a runtime sz object still compiles and a
/// forwarded class string passes through.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StaticArrayPartIr {
    /// Resolved source objects retained only for key/value diagnostics.
    /// Never contributes classes or changes the rewrite.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub resolved_objects: Vec<StaticSzObject>,
    /// Condition span for `condition && object`; absent for unconditional items.
    pub condition_span: Option<TextSpan>,
    /// Classes produced by the static object/string item (empty for dynamic).
    pub classes: Vec<String>,
    /// Finite ternary carried by an element or one of its static properties.
    #[serde(default)]
    pub ternary: Option<StaticTernaryIr>,
    /// Source span of a dynamic item's expression; absent for static items.
    #[serde(default)]
    pub dynamic_span: Option<TextSpan>,
    /// Variant keys the dynamic expression sits under, outermost first. A
    /// variant key of an `sz` object with a runtime value becomes a dynamic
    /// item of its own, and the rewrite rebuilds the keys around the
    /// expression (`_szPart({ md: { hover: x } })`). Empty for an array element.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dynamic_key_path: Vec<String>,
    /// Whether the dynamic expression is provably a string or falsy at
    /// runtime (szr-proof vocabulary). Serde default false — a stale IR can
    /// only lose the optimization, never claim safety it did not prove.
    #[serde(default)]
    pub dynamic_provable: bool,
    /// Safelist candidates statically visible inside a dynamic item (ternary
    /// branches, guarded objects). Kept per part so class discovery order
    /// stays element order — mangle IDs are assigned in discovery order.
    #[serde(default)]
    pub candidates: Vec<String>,
    /// Whether the dynamic item is an object literal that could not compile
    /// statically and degraded to the runtime `_szPart` lane. Drives a build
    /// diagnostic — unlike identifiers/calls/member expressions, which are
    /// legitimate forwarded slots and stay silent. Defaults false for older IR.
    #[serde(default)]
    pub dynamic_object_literal: bool,
    /// Stand-alone keyword families in this element's object where one side
    /// takes a runtime value beside the other side.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub group_conflicts: Vec<DynamicGroupConflictIr>,
}

/// Class/className attribute.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClassAttributeIr {
    /// Full attribute span.
    pub attribute_span: TextSpan,
    /// String literal value span without quote characters.
    pub value_span: TextSpan,
    /// Raw class string exactly as parsed after JS string unescaping.
    pub value: String,
    /// Dynamic expression span for `className={expr}` / `class={expr}`.
    pub expression_span: Option<TextSpan>,
}

/// JSX style attribute.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StyleAttributeIr {
    /// Full attribute span.
    pub attribute_span: TextSpan,
    /// Dynamic expression span for `style={expr}`.
    pub expression_span: Option<TextSpan>,
}

/// Dynamic sz object property lowered to a CSS variable class + style prop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DynamicCssVarIr {
    /// Source key text.
    pub key: String,
    /// Tailwind utility prefix.
    pub class_prefix: String,
    /// CSS custom property name, for example `--_sz-p`.
    pub var_name: String,
    /// Value transform category.
    pub category: DynamicCssVarCategory,
    /// Runtime expression span in the source module.
    pub expression_span: TextSpan,
    /// Variant prefix chain as emitted by Tailwind, for example `md:hover`.
    pub variant_prefix: Option<String>,
    /// Whether this declaration was hoisted to an ancestor style prop.
    pub hoisted: bool,
    /// Whether a companion conditional emits the utility only when the value exists.
    #[serde(default)]
    pub skip_class: bool,
}

/// Runtime value transform used when writing a CSS custom property.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DynamicCssVarCategory {
    /// `__szSpacingVar(value, key)` — the runtime helper resolves strings
    /// (`'full'`, `'100%'`, `'3/12'`, `'screen'`) as well as numbers, and the
    /// output is axis-dependent, so the original sz key rides along.
    Spacing,
    /// `__szColorVar(value, key)` — the key only names the value in a report.
    Color,
    /// `__szUnitVar(value, "deg", key)`.
    Angle,
    /// `__szUnitVar(value, "ms", key)`.
    Duration,
    /// `__szFactorVar(value, key)` — a number, or a string that spells one, is
    /// Tailwind's percent (the spacing scale on `leading`), and a string in
    /// brackets is the CSS value inside them (ADR 0042).
    Factor,
    /// Direct value passthrough so nullish/falsy values omit the custom property.
    Passthrough,
}

/// Why an attribute csszyx compiles was left as written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum UnsupportedSzIr {
    /// An `sz` with no value, or a JSX element as its value.
    NoValue,
    /// An `sz`, `szs` or `szRecover` of an element inside an `sz` value.
    Nested,
}

/// Why a `szRecover` attribute emitted no recovery token.
///
/// The two cases carry different advice — one says the value shape is wrong,
/// the other names a mode csszyx does not have — so the parser records which
/// one it saw instead of leaving the engine to collapse both into one line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum UnsupportedRecoveryIr {
    /// The attribute value was not a string literal.
    NonLiteral,
    /// A string literal naming a mode that is not `csr` or `dev-only`.
    UnknownMode(String),
}

/// Static `szRecover` attribute.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecoveryAttributeIr {
    /// Full attribute span.
    pub attribute_span: TextSpan,
    /// Recovery mode requested by the attribute.
    pub mode: RecoveryMode,
}

/// Ordered static sz object.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StaticSzObject {
    /// Properties in source order. Duplicate keys are intentionally preserved so
    /// later lowering can match JavaScript object semantics explicitly.
    pub properties: Vec<StaticSzProperty>,
}

impl StaticSzObject {
    /// Creates an empty static object.
    pub const fn empty() -> Self {
        Self {
            properties: Vec::new(),
        }
    }

    /// Returns true when the object has no properties.
    pub const fn is_empty(&self) -> bool {
        self.properties.is_empty()
    }
}

/// Static sz property.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StaticSzProperty {
    /// Source key text after string-literal unescaping.
    pub key: String,
    /// Full property span.
    pub span: TextSpan,
    /// Static value.
    pub value: StaticSzValue,
}

/// Parser-normalized static sz value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "kebab-case")]
pub enum StaticSzValue {
    /// String literal.
    String(String),
    /// Numeric literal.
    Number(f64),
    /// Boolean literal.
    Boolean(bool),
    /// Nested object for variants and conditional branches.
    Object(StaticSzObject),
}

/// IR validation and construction errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IrError {
    /// Span start offset is greater than end offset.
    InvalidSpan {
        /// Inclusive start byte offset.
        start: u32,
        /// Exclusive end byte offset.
        end: u32,
    },
}

impl std::fmt::Display for IrError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidSpan { start, end } => {
                write!(f, "invalid source span: start {start} is after end {end}")
            }
        }
    }
}

impl std::error::Error for IrError {}

#[cfg(test)]
mod tests {
    use super::{
        ClassAttributeIr, JsxOpeningElementIr, SourceIr, StaticSzObject, StaticSzProperty,
        StaticSzValue, SzAttributeIr, TextSpan,
    };

    #[test]
    fn span_rejects_reversed_offsets() {
        let err = TextSpan::new(10, 3).expect_err("span should reject reversed offsets");

        assert_eq!(
            err.to_string(),
            "invalid source span: start 10 is after end 3"
        );
    }

    #[test]
    fn span_reports_empty_and_non_empty_ranges() {
        assert!(TextSpan::new(4, 4).expect("valid span").is_empty());
        assert!(!TextSpan::new(4, 5).expect("valid span").is_empty());
    }

    #[test]
    fn empty_source_ir_reports_noop() {
        let ir = SourceIr::empty("/repo/src/App.tsx".to_string(), 128);

        assert!(ir.is_noop());
        assert_eq!(ir.source_span.len(), 128);
    }

    #[test]
    fn a_side_copy_pairs_its_one_sz_with_the_class_it_is_given() {
        // The element a spread splits: two sides, one class each.
        let element = JsxOpeningElementIr {
            opening_span: TextSpan::new(0, 40).expect("valid span"),
            parent_element_index: None,
            can_host_style: true,
            sz_attribute_indices: vec![0, 1],
            class_attribute_index: None,
            side_class_indices: vec![Some(2), None],
            rewrite_scope: super::RewriteScope::Element,
            style_attribute_index: None,
            recovery_attribute_index: None,
            has_recovery_token_attribute: false,
            has_spread_attribute: true,
            safe_style_spread: None,
            last_attribute_end: Some(39),
            element_name: "div".to_string(),
            hoisted_dynamic_css_vars: Vec::new(),
        };

        let mut side = element.empty_side();
        assert_eq!(side.sz_attribute_indices, [] as [usize; 0]);
        assert_eq!(side.rewrite_scope, super::RewriteScope::OneSide);

        // Given the second side's `sz` and class, it reads as that side alone,
        // not as the element's first side.
        side.sz_attribute_indices.push(1);
        side.class_attribute_index = None;
        assert_eq!(side.sz_sides().collect::<Vec<_>>(), vec![(1, None)]);
    }

    #[test]
    fn source_ir_keeps_source_order_and_duplicate_keys() {
        let object = StaticSzObject {
            properties: vec![
                StaticSzProperty {
                    key: "p".to_string(),
                    span: TextSpan::new(12, 16).expect("valid span"),
                    value: StaticSzValue::Number(4.0),
                },
                StaticSzProperty {
                    key: "hover".to_string(),
                    span: TextSpan::new(18, 42).expect("valid span"),
                    value: StaticSzValue::Object(StaticSzObject {
                        properties: vec![StaticSzProperty {
                            key: "p".to_string(),
                            span: TextSpan::new(27, 31).expect("valid span"),
                            value: StaticSzValue::Number(2.0),
                        }],
                    }),
                },
                StaticSzProperty {
                    key: "p".to_string(),
                    span: TextSpan::new(44, 48).expect("valid span"),
                    value: StaticSzValue::Number(6.0),
                },
            ],
        };
        let ir = SourceIr {
            filename: "/repo/src/App.tsx".to_string(),
            source_span: TextSpan::new(0, 80).expect("valid span"),
            sz_attributes: vec![SzAttributeIr {
                attribute_span: TextSpan::new(5, 52).expect("valid span"),
                value_span: TextSpan::new(9, 51).expect("valid span"),
                object,
                literal_class_name: None,
                rewrites_empty_class: false,
                ternaries: Vec::new(),
                array_parts: Vec::new(),
                runtime_fallback: false,
                runtime_fallback_spread: false,
                candidate_classes: Vec::new(),
                runtime_fallback_diagnostic: None,
                dynamic_css_vars: Vec::new(),
                dropped_dynamic_keys: Vec::new(),
                folded_attribute_spans: Vec::new(),
            }],
            unsupported_sz_attributes: Vec::new(),
            class_attributes: vec![ClassAttributeIr {
                attribute_span: TextSpan::new(54, 72).expect("valid span"),
                value_span: TextSpan::new(65, 70).expect("valid span"),
                value: "block".to_string(),
                expression_span: None,
            }],
            extracted_classes: Vec::new(),
            site_fallbacks: Vec::new(),
            szr_import_rewrite: None,
            szv_replacements: Vec::new(),
            szv_table_insertions: Vec::new(),
            uses_szv_pick: false,
            uses_szv_pick1: false,
            style_attributes: Vec::new(),
            recovery_attributes: Vec::new(),
            unsupported_recovery_attributes: Vec::new(),
            jsx_opening_elements: vec![JsxOpeningElementIr {
                opening_span: TextSpan::new(1, 73).expect("valid span"),
                parent_element_index: None,
                can_host_style: true,
                sz_attribute_indices: vec![0],
                class_attribute_index: Some(0),
                side_class_indices: Vec::new(),
                rewrite_scope: super::RewriteScope::Element,
                style_attribute_index: None,
                recovery_attribute_index: None,
                has_recovery_token_attribute: false,
                has_spread_attribute: false,
                safe_style_spread: None,
                last_attribute_end: Some(72),
                element_name: "div".to_string(),
                hoisted_dynamic_css_vars: Vec::new(),
            }],
            szs_attributes: Vec::new(),
            szs_diagnostics: Vec::new(),
            catalog_sz_objects: Vec::new(),
            duplicate_sz_attributes: Vec::new(),
            spread_split_classes: Vec::new(),
            omitted_sz_objects: Vec::new(),
            dynamic_group_conflicts: Vec::new(),
            deferred_variant_keys: Vec::new(),
        };

        assert!(!ir.is_noop());
        let keys: Vec<_> = ir.sz_attributes[0]
            .object
            .properties
            .iter()
            .map(|prop| prop.key.as_str())
            .collect();

        assert_eq!(keys, ["p", "hover", "p"]);
    }

    #[test]
    fn an_attribute_left_as_written_is_not_a_noop() {
        let mut ir = SourceIr::empty("/repo/src/App.tsx".to_string(), 0);
        ir.unsupported_sz_attributes
            .push((0, crate::transform::UnsupportedSzIr::Nested));

        assert!(!ir.is_noop());
    }
}
