//! Single-file declarator scope tracker.
//!
//! Records the source span of every same-file `const`/`let`/`var` binding's
//! initializer so later lowering passes can resolve `sz={NAME}` references.
//! Hand-rolled over the oxc-parser AST without pulling in `oxc_semantic`:
//! covers the single-file declarator cases the parity fixtures need, sidesteps
//! the `oxc_semantic` version-churn tax, and keeps the surface area auditable.
//!
//! Scope of this module: same-file bindings whose lexical span contains the
//! JSX expression being lowered. Modules-as-arguments and import-graph
//! resolution are deliberately out of scope for this slice; later slices can
//! extend [`DeclaratorScope`] without changing the public API.

use oxc_ast::ast::{
    ArrowFunctionExpression, AssignmentTargetPropertyIdentifier, BindingIdentifier, BindingPattern,
    BlockStatement, CatchClause, Class, Expression, ForInStatement, ForOfStatement, ForStatement,
    Function, FunctionBody, ImportDeclaration, ObjectExpression, ObjectPropertyKind, Program,
    PropertyKey, SimpleAssignmentTarget, StaticBlock, StaticMemberExpression, SwitchStatement,
    TSInterfaceDeclaration, TSModuleBlock, TSType, TSTypeAliasDeclaration,
    TSTypeParameterDeclaration, VariableDeclaration, VariableDeclarationKind,
};
use oxc_ast_visit::{walk, Visit};
use oxc_span::GetSpan;
use oxc_syntax::scope::ScopeFlags;
use std::cmp::Reverse;
use std::collections::HashMap;
use std::marker::PhantomData;

use super::TextSpan;

/// A single declarator binding recorded by the scope walker.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BindingEntry {
    /// Source span of the initializer expression (the RHS of `const X = ...`).
    pub initializer: TextSpan,
    /// Source span of the binding declarator.
    pub binding: TextSpan,
    /// Lexical scope span that owns this binding.
    pub scope: TextSpan,
    /// Declarator kind so callers can decide on hoisting / mutability rules
    /// when they grow beyond the single-file slice.
    pub kind: VariableDeclarationKind,
}

/// Every binding of one file, by name.
///
/// Indexed by name so a lookup reads the bindings of that name only: a
/// generated or barrel-like file holds hundreds of components, and scanning
/// all of its bindings for every `sz` read made lowering it grow with the
/// square of its size.
#[derive(Debug, Default)]
pub struct DeclaratorScope<'a> {
    names: HashMap<String, Names<'a>>,
    /// The program the initializers point into, held for as long as the scope.
    program: PhantomData<&'a Program<'a>>,
}

/// What a file binds under one name.
#[derive(Debug, Default)]
struct Names<'a> {
    /// `const`/`let`/`var` declarators with an initializer, in source order.
    declarators: Vec<Declarator<'a>>,
    /// Every binding of the name other than an import (a parameter, a
    /// declaration in any scope, a function or class name, a catch clause),
    /// with the scope it is visible in.
    bound: Vec<BoundName>,
    /// Where the file writes to the name: `name = …`, `name++`, a
    /// destructuring assignment, a `for (name of …)` head.
    writes: Vec<u32>,
    /// Whether a write reaches no binding of the file, so it writes the
    /// import of that name.
    import_written: bool,
}

impl Names<'_> {
    /// Give each write to the binding it writes: the binding of the name
    /// whose scope is the narrowest one holding the write, or the import when
    /// none holds it. Asked once the whole file is read, so a `var` or a
    /// function declared after the write is already known.
    ///
    /// Two bindings tied for narrowest (a name declared twice in one scope)
    /// are both taken as written.
    ///
    /// O(W·B + D·W) for W writes, B bindings and D declarators of the name:
    /// each write reads the bindings twice, each declarator the written list
    /// once. A loop counter every component of a file names the same is the
    /// large case; 3,200 such components lower in 18 ms on native. Sorting
    /// the list for a binary search would make the second term D·log W, at
    /// 1.8 KB gzip of wasm for `sort_unstable` (measured 2026-12-07).
    fn resolve_writes(&mut self) {
        let mut written: Vec<u32> = Vec::new();
        for &write in &self.writes {
            let holding = |bound: &&BoundName| span_contains(bound.scope, write);
            let Some(narrowest) = self
                .bound
                .iter()
                .filter(holding)
                .map(|b| b.scope.len())
                .min()
            else {
                self.import_written = true;
                continue;
            };
            written.extend(
                self.bound
                    .iter()
                    .filter(holding)
                    .filter(|bound| bound.scope.len() == narrowest)
                    .map(|bound| bound.at),
            );
        }
        for declarator in &mut self.declarators {
            declarator.written = written.contains(&declarator.entry.binding.start);
        }
    }
}

/// One declarator, and the initializer it was declared with.
#[derive(Debug)]
struct Declarator<'a> {
    entry: BindingEntry,
    /// Whether a write in the file rebinds this declarator, so its
    /// initializer is no longer the value it holds.
    written: bool,
    /// Captured from the program the scope was built from, so a lookup does
    /// not walk the program again to find it.
    initializer: *const Expression<'a>,
}

/// One binding the file declares, and where it can be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct BoundName {
    /// Start of the binding identifier, which tells a declarator's own name
    /// apart from another binding of the same name.
    at: u32,
    /// The span the binding is visible in. Never narrower than the language
    /// scope: a `var` takes its function, a parameter its whole function.
    scope: TextSpan,
    /// Whether a `var` declares it.
    var: bool,
}

impl<'a> DeclaratorScope<'a> {
    /// Build a scope by walking the bindings `program` declares.
    pub fn from_program(program: &'a Program<'a>) -> Self {
        let mut collector = ScopeCollector {
            names: HashMap::new(),
            last_bound: None,
            scope: text_span(program.span),
            var_scope: text_span(program.span),
            in_var: false,
        };
        collector.visit_program(program);
        for names in collector.names.values_mut() {
            names.resolve_writes();
        }
        Self {
            names: collector.names,
            program: PhantomData,
        }
    }

    /// Whether the read of `name` at `reference_start` is a read of its import.
    ///
    /// False when a binding of the same name is visible there (a parameter
    /// `({ card })`, an inner `let card`, a catch clause), since it holds a
    /// value the imported module never exported, or when a write in the file
    /// reaches the import itself. A binding whose scope does not hold the
    /// read, and a write to such a binding, leave it the import. Refusing too often costs a precompile; reading the
    /// import where the code reads something else ships the wrong style.
    #[inline(never)]
    pub fn reads_only_the_import(&self, name: &str, reference_start: u32) -> bool {
        self.names.get(name).is_none_or(|names| {
            !names.import_written
                && !names
                    .bound
                    .iter()
                    .any(|bound| span_contains(bound.scope, reference_start))
        })
    }

    /// Whether `name` read at `first`, and read again later at `second`, gives
    /// the same value: the binding read at `second` holds both reads, and
    /// nothing in its scope writes to the name. An import is refused, since its
    /// module may write to it, and so is a `var`: one binding serves every turn
    /// of a loop.
    pub fn reads_one_value(&self, name: &str, first: u32, second: u32) -> bool {
        self.binding_read(name, second)
            .is_some_and(|bound| !bound.var && span_contains(bound.scope, first))
    }

    /// Whether `name` read at `reference` reads the binding declared at
    /// `binding`, or the import of that name for `None`, and still holds what
    /// it was declared with. The declaration may stand below the read.
    pub fn reads_binding(&self, name: &str, binding: Option<u32>, reference: u32) -> bool {
        binding.map_or_else(
            || self.reads_only_the_import(name, reference),
            |at| {
                self.binding_read(name, reference)
                    .is_some_and(|bound| bound.at == at)
            },
        )
    }

    /// The binding `name` reads at `reference`, the narrowest one visible
    /// there, when nothing in its scope writes to the name. `None` where one
    /// scope declares the name twice: which of them is read is not asked.
    #[inline(never)]
    fn binding_read(&self, name: &str, reference: u32) -> Option<BoundName> {
        let names = self.names.get(name)?;
        let mut read = None;
        let mut narrowest = u32::MAX;
        for bound in &names.bound {
            let width = bound.scope.len();
            if width <= narrowest && span_contains(bound.scope, reference) {
                read = (width < narrowest).then_some(*bound);
                narrowest = width;
            }
        }
        read.filter(|read| {
            !names
                .writes
                .iter()
                .any(|&write| span_contains(read.scope, write))
        })
    }

    /// Whether the file writes to any binding named `name`, or its import.
    #[cfg(test)]
    pub fn is_reassigned(&self, name: &str) -> bool {
        self.names
            .get(name)
            .is_some_and(|names| !names.writes.is_empty())
    }

    /// Returns the most recent binding for `name`, or `None` if absent.
    ///
    /// "Most recent" matters because a later declarator can shadow an
    /// earlier one in the same source file (e.g. `const X = ...; const X
    /// = ...` is a syntax error in standalone scopes but valid across
    /// `if`/`else` branches that have been hoisted to a single arena).
    /// Returning the last entry mirrors the runtime semantics of JS scope
    /// rules in the most common patterns we care about.
    #[cfg(test)]
    pub fn resolve(&self, name: &str) -> Option<&BindingEntry> {
        self.names
            .get(name)?
            .declarators
            .last()
            .map(|declarator| &declarator.entry)
    }

    /// Resolve the closest visible binding for `name` before `reference_start`.
    ///
    /// This deliberately rejects declarations that appear after the JSX
    /// reference and declarations whose lexical scope span does not contain the
    /// reference. That prevents the native parser from using a later hot-reload
    /// edit or a sibling function's local const as if it were visible.
    ///
    /// A declarator is also rejected when another binding of the name that
    /// is visible at the reference sits in a scope no wider than its own: a
    /// parameter, catch clause or destructured name closer to the read holds
    /// a value the initializer does not describe.
    ///
    /// Nor is a binding read inside its own declarator. It has no value there
    /// yet, except in a function that runs later, which is left to the runtime
    /// too. So a read always follows the whole declarator it resolves to, and
    /// every walk that goes from a name to its initializer ends: each step
    /// lands earlier in the file than the one before.
    #[cfg(test)]
    pub fn resolve_before(&self, name: &str, reference_start: u32) -> Option<&BindingEntry> {
        self.declarator_before(name, reference_start)
            .map(|declarator| &declarator.entry)
    }

    #[inline(never)]
    fn declarator_before(&self, name: &str, reference_start: u32) -> Option<&Declarator<'a>> {
        let names = self.names.get(name)?;
        let found = names
            .declarators
            .iter()
            .filter(|declarator| {
                declarator.entry.binding.end <= reference_start
                    && span_contains(declarator.entry.scope, reference_start)
            })
            .max_by_key(|declarator| {
                (
                    Reverse(declarator.entry.scope.len()),
                    declarator.entry.binding.start,
                )
            })?;
        let entry = &found.entry;
        let shadowed = names.bound.iter().any(|bound| {
            bound.at != entry.binding.start
                && span_contains(bound.scope, reference_start)
                && bound.scope.len() <= entry.scope.len()
        });
        (!shadowed).then_some(found)
    }

    /// Total number of recorded declarators.
    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.names
            .values()
            .map(|names| names.declarators.len())
            .sum()
    }

    /// Convenience for tests + diagnostics — was anything recorded?
    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Internal iterator used by tests, in source order; not part of the
    /// stable surface.
    #[cfg(test)]
    pub(crate) fn entries(&self) -> impl Iterator<Item = (&str, &BindingEntry)> {
        let mut all: Vec<(&str, &BindingEntry)> = self
            .names
            .iter()
            .flat_map(|(name, names)| {
                names
                    .declarators
                    .iter()
                    .map(move |declarator| (name.as_str(), &declarator.entry))
            })
            .collect();
        all.sort_by_key(|(_, entry)| entry.binding.start);
        all.into_iter()
    }

    /// The initializer of the binding `name` reads at `reference_start`.
    ///
    /// `None` for an unknown name, a destructured binding, a binding another
    /// one shadows there, or a binding written to again: it no longer holds
    /// its initializer, and folding it would describe a value the runtime has
    /// already replaced.
    pub fn resolve_initializer_before(
        &self,
        name: &str,
        reference_start: u32,
    ) -> Option<&'a Expression<'a>> {
        self.declarator_before(name, reference_start)
            .filter(|declarator| !declarator.written)
            .map(Declarator::initializer)
    }

    /// Like [`Self::resolve_initializer_before`] but only follows a `const`
    /// binding. A `let`/`var` may be reassigned after its initializer, so
    /// resolving its first value would be unsound — callers that fold a binding
    /// into a static value (e.g. szv config resolution) must use this.
    pub fn resolve_const_initializer_before(
        &self,
        name: &str,
        reference_start: u32,
    ) -> Option<&'a Expression<'a>> {
        let declarator = self.declarator_before(name, reference_start)?;
        (declarator.entry.kind == VariableDeclarationKind::Const).then(|| declarator.initializer())
    }

    /// The value a named-property read takes from a same-file object
    /// literal, followed through bindings and nested reads: for
    /// `const theme = { a: …, b: { p: 4 } }`, `theme.b` selects `{ p: 4 }`.
    ///
    /// `None` when the object is not such a literal, when no key matches,
    /// when the member is a method or an accessor, or when a spread or a
    /// computed key after the last match could replace it.
    pub fn selected_property_before(
        &self,
        member: &'a StaticMemberExpression<'a>,
    ) -> Option<&'a Expression<'a>> {
        match self.selected_member_before(member) {
            SelectedMember::Value(value) => Some(value),
            SelectedMember::Function | SelectedMember::Unknown => None,
        }
    }

    /// What a named-property read finds in a same-file object literal; see
    /// [`SelectedMember`].
    pub fn selected_member_before(
        &self,
        member: &'a StaticMemberExpression<'a>,
    ) -> SelectedMember<'a> {
        let Some(object) = self.object_literal(&member.object) else {
            return SelectedMember::Unknown;
        };
        for property in object.properties.iter().rev() {
            // A method under another name does not hide the members before it.
            let (key, found) = match property {
                ObjectPropertyKind::ObjectProperty(property) => {
                    (&property.key, SelectedMember::Value(&property.value))
                }
                ObjectPropertyKind::MethodProperty(method) => {
                    (&method.key, SelectedMember::Function)
                }
                ObjectPropertyKind::SpreadProperty(_) => return SelectedMember::Unknown,
            };
            match key {
                PropertyKey::StaticIdentifier(key) if key.name == member.property.name => {
                    return found;
                }
                PropertyKey::StaticStringLiteral(key) | PropertyKey::StringLiteral(key)
                    if key.value.as_str() == Some(member.property.name.as_str()) =>
                {
                    return found;
                }
                PropertyKey::StaticIdentifier(_)
                | PropertyKey::StaticStringLiteral(_)
                | PropertyKey::StringLiteral(_)
                | PropertyKey::StaticNumericLiteral(_)
                | PropertyKey::NumericLiteral(_) => {}
                _ => return SelectedMember::Unknown,
            }
        }
        SelectedMember::Unknown
    }

    /// Whether an expression is a same-file object literal, written there or
    /// read through bindings and named-property reads.
    pub fn is_object_literal_before(&self, expression: &'a Expression<'a>) -> bool {
        self.object_literal(expression).is_some()
    }

    /// The object literal an expression is, through wrappers, same-file
    /// bindings and named-property reads.
    fn object_literal(&self, expression: &'a Expression<'a>) -> Option<&'a ObjectExpression<'a>> {
        match expression.get_inner_expression() {
            Expression::ObjectExpression(object) => Some(object),
            Expression::Identifier(identifier) => self.object_literal(
                self.resolve_initializer_before(&identifier.name, identifier.span.start)?,
            ),
            Expression::StaticMemberExpression(member) => {
                self.object_literal(self.selected_property_before(member)?)
            }
            _ => None,
        }
    }
}

impl<'a> Declarator<'a> {
    const fn initializer(&self) -> &'a Expression<'a> {
        // SAFETY: captured from the program the scope was built from, which
        // `DeclaratorScope<'a>` borrows for `'a`; the AST arena is immutable
        // for that borrow, so the expression is still where it was read.
        unsafe { &*self.initializer }
    }
}

/// What a named-property read finds in a same-file object literal.
#[derive(Debug, Clone, Copy)]
pub enum SelectedMember<'a> {
    /// The value the last matching key holds.
    Value(&'a Expression<'a>),
    /// A method, getter or setter under the name: the read takes it and no
    /// sibling, and the build cannot say what calling it gives.
    Function,
    /// Not such a literal, no matching key, or a spread or computed key
    /// after the last match that could replace it.
    Unknown,
}

struct ScopeCollector<'a> {
    names: HashMap<String, Names<'a>>,
    /// Start of the binding recorded last, so a function declaration's name,
    /// recorded before its scope opens, is not recorded again inside it.
    last_bound: Option<u32>,
    /// The innermost scope the walk is in.
    scope: TextSpan,
    /// The function body (or the program) a `var` here is scoped to.
    var_scope: TextSpan,
    /// Whether the bindings being walked belong to a `var` declaration.
    in_var: bool,
}

/// What [`ScopeCollector::enter`] replaced, for [`ScopeCollector::leave`].
#[derive(Clone, Copy)]
struct Outer {
    scope: TextSpan,
    var_scope: TextSpan,
    in_var: bool,
}

impl<'a> ScopeCollector<'a> {
    /// The record for `name`, made on first use.
    #[inline(never)]
    fn names_of(&mut self, name: &str) -> &mut Names<'a> {
        if !self.names.contains_key(name) {
            self.names.insert(name.to_owned(), Names::default());
        }
        self.names.get_mut(name).expect("inserted above")
    }

    /// Out of line: the walk reaches a binding name from every node that has
    /// one, and inlining the push at each of them cost the wasm artifact
    /// about 1.5 KB gzip (1,470 B measured 2026-12-07).
    #[inline(never)]
    fn record_bound(&mut self, name: &str, at: u32, scope: TextSpan) {
        if self.last_bound == Some(at) {
            return;
        }
        self.last_bound = Some(at);
        let var = self.in_var;
        self.names_of(name).bound.push(BoundName { at, scope, var });
    }

    /// Out of line for the reason [`Self::record_bound`] is.
    #[inline(never)]
    fn record_reassigned(&mut self, name: &str, at: u32) {
        self.names_of(name).writes.push(at);
    }

    /// Open the scope of a node that has one, leaving the `var` mode of an
    /// enclosing declaration outside it; a function body also takes the
    /// `var`s declared in it. Out of line, as a pair rather than one helper
    /// taking the walk as a closure, which compiled once per node kind.
    #[inline(never)]
    fn enter(&mut self, span: oxc_span::Span, takes_var: bool) -> Outer {
        let outer = Outer {
            scope: self.scope,
            var_scope: self.var_scope,
            in_var: self.in_var,
        };
        self.scope = text_span(span);
        if takes_var {
            self.var_scope = self.scope;
        }
        self.in_var = false;
        outer
    }

    #[inline(never)]
    const fn leave(&mut self, outer: Outer) {
        self.scope = outer.scope;
        self.var_scope = outer.var_scope;
        self.in_var = outer.in_var;
    }

    /// Record the `const`/`let`/`var` declarators of `decl` that have an
    /// initializer and bind one name.
    #[inline(never)]
    fn record_declarators(&mut self, decl: &VariableDeclaration<'a>) {
        for declarator in &decl.declarations {
            let Some(init) = &declarator.init else {
                continue;
            };
            let BindingPattern::BindingIdentifier(id) = &declarator.id else {
                continue;
            };
            let entry = BindingEntry {
                initializer: text_span(init.span()),
                binding: text_span(declarator.span()),
                scope: self.scope,
                kind: decl.kind,
            };
            self.names_of(id.name.as_str())
                .declarators
                .push(Declarator {
                    entry,
                    written: false,
                    initializer: std::ptr::from_ref(init),
                });
        }
    }
}

impl<'a> Visit<'a> for ScopeCollector<'a> {
    #[inline(never)]
    fn visit_block_statement(&mut self, block: &BlockStatement<'a>) {
        let outer = self.enter(block.span, false);
        walk::walk_block_statement(self, block);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_function_body(&mut self, body: &FunctionBody<'a>) {
        let outer = self.enter(body.span, true);
        walk::walk_function_body(self, body);
        self.leave(outer);
    }

    // The parameters are visible in the whole function. A declaration's own
    // name is visible around it, so it is recorded before the function's
    // scope opens; an expression's name only inside it.
    #[inline(never)]
    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        if function.is_declaration() {
            if let Some(id) = &function.id {
                self.record_bound(id.name.as_str(), id.span.start, self.scope);
            }
        }
        let outer = self.enter(function.span, false);
        walk::walk_function(self, function, flags);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_arrow_function_expression(&mut self, arrow: &ArrowFunctionExpression<'a>) {
        let outer = self.enter(arrow.span, false);
        walk::walk_arrow_function_expression(self, arrow);
        self.leave(outer);
    }

    // A class expression's name is bound inside the class only; a
    // declaration's around it, where the walk already is.
    #[inline(never)]
    fn visit_class(&mut self, class: &Class<'a>) {
        if class.is_declaration() {
            walk::walk_class(self, class);
            return;
        }
        let outer = self.enter(class.span, false);
        walk::walk_class(self, class);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_static_block(&mut self, block: &StaticBlock<'a>) {
        let outer = self.enter(block.span, true);
        walk::walk_static_block(self, block);
        self.leave(outer);
    }

    // A namespace or `declare module` body holds its own declarations, `var`
    // included.
    #[inline(never)]
    fn visit_ts_module_block(&mut self, block: &TSModuleBlock<'a>) {
        let outer = self.enter(block.span, true);
        walk::walk_ts_module_block(self, block);
        self.leave(outer);
    }

    // Every `case` of a switch shares one scope, the switch's.
    #[inline(never)]
    fn visit_switch_statement(&mut self, statement: &SwitchStatement<'a>) {
        let outer = self.enter(statement.span, false);
        walk::walk_switch_statement(self, statement);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_catch_clause(&mut self, clause: &CatchClause<'a>) {
        let outer = self.enter(clause.span, false);
        walk::walk_catch_clause(self, clause);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_for_statement(&mut self, statement: &ForStatement<'a>) {
        let outer = self.enter(statement.span, false);
        walk::walk_for_statement(self, statement);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_for_in_statement(&mut self, statement: &ForInStatement<'a>) {
        let outer = self.enter(statement.span, false);
        walk::walk_for_in_statement(self, statement);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_for_of_statement(&mut self, statement: &ForOfStatement<'a>) {
        let outer = self.enter(statement.span, false);
        walk::walk_for_of_statement(self, statement);
        self.leave(outer);
    }

    #[inline(never)]
    fn visit_variable_declaration(&mut self, decl: &VariableDeclaration<'a>) {
        self.record_declarators(decl);
        let in_var = self.in_var;
        self.in_var = decl.kind == VariableDeclarationKind::Var;
        walk::walk_variable_declaration(self, decl);
        self.in_var = in_var;
    }

    // Not walked: an import's local name is the binding the others are told
    // apart from, and an import declares nothing else.
    fn visit_import_declaration(&mut self, _declaration: &ImportDeclaration<'a>) {}

    // Not walked: a type binds no value, so a parameter of a function type, a
    // signature in an interface or a type alias of the same name leaves the
    // import, or an outer object, the value the code reads.
    fn visit_ts_type(&mut self, _type: &TSType<'a>) {}

    fn visit_ts_interface_declaration(&mut self, _declaration: &TSInterfaceDeclaration<'a>) {}

    fn visit_ts_type_alias_declaration(&mut self, _declaration: &TSTypeAliasDeclaration<'a>) {}

    // A type parameter (`function f<card>()`, `class K<card>`, `<card,>() =>`)
    // names a type inside the generic, so a read of `card` there is still the
    // value outside it.
    fn visit_ts_type_parameter_declaration(
        &mut self,
        _declaration: &TSTypeParameterDeclaration<'a>,
    ) {
    }

    #[inline(never)]
    fn visit_binding_identifier(&mut self, identifier: &BindingIdentifier<'a>) {
        let scope = if self.in_var {
            self.var_scope
        } else {
            self.scope
        };
        self.record_bound(identifier.name.as_str(), identifier.span.start, scope);
    }

    // Every write that rebinds a name reaches one of these two: `name = …`,
    // a destructuring assignment, `name++`, a `for (name of …)` head. A
    // member write (`s.p = 8`) mutates the object the binding still points
    // at, which is the documented compile-time-value contract rather than a
    // rebinding, and is not decidable here anyway.
    #[inline(never)]
    fn visit_simple_assignment_target(&mut self, target: &SimpleAssignmentTarget<'a>) {
        // A TS wrapper (`(s as T) = …`, `s! = …`, `satisfies`, `<T>s`) writes
        // the name it wraps.
        let written = match target {
            SimpleAssignmentTarget::AssignmentTargetIdentifier(id) => Some(&**id),
            _ => match target
                .get_expression()
                .map(Expression::get_inner_expression)
            {
                Some(Expression::Identifier(id)) => Some(&**id),
                _ => None,
            },
        };
        if let Some(id) = written {
            self.record_reassigned(id.name.as_str(), id.span.start);
        }
        walk::walk_simple_assignment_target(self, target);
    }

    #[inline(never)]
    fn visit_assignment_target_property_identifier(
        &mut self,
        property: &AssignmentTargetPropertyIdentifier<'a>,
    ) {
        self.record_reassigned(property.binding.name.as_str(), property.binding.span.start);
        walk::walk_assignment_target_property_identifier(self, property);
    }
}

fn text_span(span: oxc_span::Span) -> TextSpan {
    TextSpan::new(span.start, span.end).expect("oxc-parser produced inverted span")
}

/// Whether `offset` lies inside `span`. The end is exclusive, as oxc's are:
/// a write starting right after a block's `}` is outside the block.
const fn span_contains(span: TextSpan, offset: u32) -> bool {
    span.start <= offset && offset < span.end
}

#[cfg(test)]
mod tests {
    use oxc_allocator::Allocator;
    use oxc_parser::Parser;
    use oxc_span::{GetSpan, SourceType};

    use super::{DeclaratorScope, VariableDeclarationKind};

    /// The scope of a fixture. The arena and the program are leaked, as a
    /// test may: the scope borrows the program for as long as it lives.
    fn build_scope(source: &str) -> (DeclaratorScope<'static>, String) {
        let allocator: &'static Allocator = Box::leak(Box::default());
        let source: &'static str = Box::leak(source.to_owned().into_boxed_str());
        let parsed = Box::leak(Box::new(
            Parser::new(allocator, source, SourceType::tsx()).parse(),
        ));
        assert!(
            !parsed.fatal_error,
            "fixture failed to parse: {:?}",
            parsed.diagnostics
        );
        let scope = DeclaratorScope::from_program(&parsed.program);
        (scope, source.to_string())
    }

    fn span_text(source: &str, start: u32, end: u32) -> &str {
        &source[start as usize..end as usize]
    }

    fn offset_of(source: &str, needle: &str) -> u32 {
        u32::try_from(source.find(needle).expect("needle exists")).expect("fixture offset fits u32")
    }

    /// The source text the last `const` initializer of `source` selects, when
    /// that initializer is a named-property read.
    fn selected_text(source: &str) -> Option<String> {
        use oxc_ast::ast::{Expression, Statement};
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::tsx()).parse();
        let scope = DeclaratorScope::from_program(&parsed.program);
        let Some(Statement::VariableDeclaration(declaration)) = parsed.program.body.last() else {
            panic!("the fixture ends with a const");
        };
        let Some(Expression::StaticMemberExpression(member)) = &declaration.declarations[0].init
        else {
            panic!("the last const reads a named property");
        };
        scope
            .selected_property_before(member)
            .map(|value| span_text(source, value.span().start, value.span().end).to_owned())
    }

    #[test]
    fn a_member_read_selects_the_last_matching_property() {
        assert_eq!(
            selected_text("const m = { 1: 'n', 'b': 'q', b: 'r', c: 's' };\nconst a = m.b;"),
            Some("'r'".to_owned())
        );
        assert_eq!(
            selected_text("const m = { b: 'r', 'c': 's' };\nconst a = (m as const).c;"),
            Some("'s'".to_owned())
        );
        assert_eq!(
            selected_text("const m = { n: { b: 1 } };\nconst a = m.n.b;"),
            Some("1".to_owned())
        );
        // A string key after the match names another property, so the read
        // passes it and lands on the identifier key it was written as.
        assert_eq!(
            selected_text("const m = { a: 'x', 'b': 'y' };\nconst a = m.a;"),
            Some("'x'".to_owned())
        );
    }

    #[test]
    fn a_member_read_declines_what_could_replace_the_match() {
        for source in [
            "const m = { b: 1, [k]: 2 };\nconst a = m.b;",
            "const m = { b: 1, ...o };\nconst a = m.b;",
            "const m = { c: 1 };\nconst a = m.b;",
            "const a = f().b;",
            "const m = { b: m.b };\nconst a = m.b.c;",
        ] {
            assert_eq!(selected_text(source), None, "{source}");
        }
    }

    #[test]
    fn records_top_level_const_initializer() {
        let (scope, source) =
            build_scope("const BASE = { p: 4 };\nconst App = () => <div sz={BASE} />;\n");

        let entry = scope.resolve("BASE").expect("BASE binding");
        assert_eq!(entry.kind, VariableDeclarationKind::Const);
        assert_eq!(
            span_text(&source, entry.initializer.start, entry.initializer.end),
            "{ p: 4 }",
        );
    }

    #[test]
    fn records_top_level_let_initializer() {
        let (scope, source) = build_scope("let theme = { dark: true };");

        let entry = scope.resolve("theme").expect("theme binding");
        assert_eq!(entry.kind, VariableDeclarationKind::Let);
        assert_eq!(
            span_text(&source, entry.initializer.start, entry.initializer.end),
            "{ dark: true }",
        );
    }

    #[test]
    fn records_multiple_declarators_in_one_statement() {
        let (scope, source) = build_scope("const A = 1, B = { x: 1 }, C = [1, 2];");

        assert_eq!(scope.len(), 3);
        assert_eq!(
            span_text(
                &source,
                scope.resolve("A").unwrap().initializer.start,
                scope.resolve("A").unwrap().initializer.end,
            ),
            "1",
        );
        assert_eq!(
            span_text(
                &source,
                scope.resolve("B").unwrap().initializer.start,
                scope.resolve("B").unwrap().initializer.end,
            ),
            "{ x: 1 }",
        );
        assert_eq!(
            span_text(
                &source,
                scope.resolve("C").unwrap().initializer.start,
                scope.resolve("C").unwrap().initializer.end,
            ),
            "[1, 2]",
        );
    }

    #[test]
    fn records_export_named_declaration() {
        let (scope, source) = build_scope("export const BASE = { p: 4 };");

        let entry = scope.resolve("BASE").expect("export const records");
        assert_eq!(
            span_text(&source, entry.initializer.start, entry.initializer.end),
            "{ p: 4 }",
        );
    }

    #[test]
    fn records_function_body_local_initializer() {
        let source =
            "const App = () => {\n  const BASE = { p: 4 };\n  return <div sz={BASE} />;\n};";
        let (scope, source) = build_scope(source);

        let reference = offset_of(&source, "BASE} />");
        let entry = scope
            .resolve_before("BASE", reference)
            .expect("function-body local binding");
        assert_eq!(
            span_text(&source, entry.initializer.start, entry.initializer.end),
            "{ p: 4 }",
        );
    }

    #[test]
    fn resolve_before_prefers_inner_scope() {
        let source = "const BASE = { p: 1 };\nconst App = () => {\n  const BASE = { p: 4 };\n  return <div sz={BASE} />;\n};";
        let (scope, source) = build_scope(source);

        let reference = offset_of(&source, "BASE} />");
        let entry = scope
            .resolve_before("BASE", reference)
            .expect("visible inner binding");
        assert_eq!(
            span_text(&source, entry.initializer.start, entry.initializer.end),
            "{ p: 4 }",
        );
    }

    #[test]
    fn resolve_before_respects_nested_block_boundaries() {
        let source =
            "const BASE = { p: 1 }; { const BASE = { p: 4 }; consume(BASE); } consume(BASE);";
        let (scope, source) = build_scope(source);
        let inner_reference = offset_of(&source, "BASE); }");
        let outer_reference = u32::try_from(source.rfind("BASE);").expect("outer reference"))
            .expect("test source offset fits u32");

        let inner = scope
            .resolve_before("BASE", inner_reference)
            .expect("inner block binding");
        let outer = scope
            .resolve_before("BASE", outer_reference)
            .expect("program binding");

        assert_eq!(
            span_text(&source, inner.initializer.start, inner.initializer.end),
            "{ p: 4 }"
        );
        assert_eq!(
            span_text(&source, outer.initializer.start, outer.initializer.end),
            "{ p: 1 }"
        );
    }

    #[test]
    fn resolve_before_rejects_later_binding() {
        let source = "const App = () => <div sz={BASE} />;\nconst BASE = { p: 4 };";
        let (scope, source) = build_scope(source);

        let reference = offset_of(&source, "BASE} />");
        assert!(scope.resolve_before("BASE", reference).is_none());
    }

    #[test]
    fn resolve_before_rejects_sibling_function_local() {
        let source = "const A = () => {\n  const BASE = { p: 4 };\n  return null;\n};\nconst B = () => <div sz={BASE} />;";
        let (scope, source) = build_scope(source);

        let reference = offset_of(&source, "BASE} />");
        assert!(scope.resolve_before("BASE", reference).is_none());
    }

    #[test]
    fn skips_declarators_without_initializer() {
        let (scope, _) = build_scope("let pending;");
        assert!(scope.is_empty());
    }

    #[test]
    fn skips_destructuring_patterns() {
        let (scope, _) = build_scope("const { p } = { p: 4 };\nconst [a] = [1];");
        // Destructured names are deliberately not tracked in this slice —
        // see comment in collect_var_declarations.
        assert!(scope.resolve("p").is_none());
        assert!(scope.resolve("a").is_none());
    }

    #[test]
    fn ignores_function_and_class_declarations() {
        let (scope, _) =
            build_scope("function helper() { return 1; }\nclass Widget {}\nconst USED = 'x';");

        assert_eq!(scope.len(), 1);
        assert!(scope.resolve("helper").is_none());
        assert!(scope.resolve("Widget").is_none());
        assert!(scope.resolve("USED").is_some());
    }

    #[test]
    fn an_anonymous_default_export_still_opens_a_scope_for_its_parameters() {
        let (scope, source) = build_scope(
            "import { cn } from 'm';\nexport default function (cn) { return cn /*param*/; }\nconst a = cn /*import*/;",
        );
        let at = |marker: &str| u32::try_from(source.find(marker).unwrap() - 3).unwrap();

        assert!(!scope.reads_only_the_import("cn", at("/*param*/")));
        assert!(scope.reads_only_the_import("cn", at("/*import*/")));
    }

    #[test]
    fn returns_most_recent_when_name_repeats_in_branches() {
        // Same name declared in two top-level branches is an invalid JS
        // program in a single scope, but JS parses it as two separate
        // declarations. Our resolver returns the LAST one — that mirrors
        // the runtime "later declaration wins" rule and matches what a
        // user editing a file would expect after a hot reload.
        let (scope, source) = build_scope("const X = 1;\nconst Y = 2;\nconst X = { p: 4 };");

        let entry = scope.resolve("X").expect("shadowed X resolves to latest");
        assert_eq!(
            span_text(&source, entry.initializer.start, entry.initializer.end),
            "{ p: 4 }",
        );
    }

    #[test]
    fn returns_none_for_unknown_names() {
        let (scope, _) = build_scope("const A = 1;");
        assert!(scope.resolve("missing").is_none());
    }

    #[test]
    fn resolves_initializer_nodes_with_position_and_const_guards() {
        let source =
            "const BASE = { p: 4 };\nlet mutable = { m: 2 };\nconst App = () => <div sz={BASE} />;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::tsx()).parse();
        assert!(!parsed.fatal_error, "{:?}", parsed.diagnostics);
        let scope = DeclaratorScope::from_program(&parsed.program);
        let reference = offset_of(source, "BASE} />");

        let positioned = scope
            .resolve_initializer_before("BASE", reference)
            .expect("positioned initializer");
        assert_eq!(
            span_text(source, positioned.span().start, positioned.span().end),
            "{ p: 4 }"
        );
        assert!(scope
            .resolve_const_initializer_before("BASE", reference)
            .is_some());
        assert!(scope
            .resolve_const_initializer_before("mutable", reference)
            .is_none());
        assert!(scope
            .resolve_initializer_before("missing", reference)
            .is_none());

        assert_eq!(
            scope.entries().map(|(name, _)| name).collect::<Vec<_>>(),
            ["BASE", "mutable", "App"]
        );
    }

    #[test]
    fn a_binding_is_not_read_inside_its_own_initializer() {
        // What ends every walk through names: each step lands before the one
        // it came from. An outer binding of the name is not read either.
        for source in [
            "const D = D /*read*/;",
            "const D = { a: D /*read*/ };",
            "const D = 4;\n{ const D = D /*read*/; }",
        ] {
            let (scope, source) = build_scope(source);
            assert!(
                scope
                    .resolve_initializer_before("D", offset_of(&source, "D /*read*/"))
                    .is_none(),
                "{source}"
            );
        }
    }

    #[test]
    fn refuses_the_initializer_of_a_binding_that_is_written_to_again() {
        // The whole point: folding `{ p: 4 }` here would emit a class for a
        // value the runtime has already replaced with `{ p: 8 }` — wrong
        // output rather than absent output.
        let source = "let s = { p: 4 };\ns = { p: 8 };\nconst App = () => <div sz={s} />;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::tsx()).parse();
        assert!(!parsed.fatal_error, "{:?}", parsed.diagnostics);
        let scope = DeclaratorScope::from_program(&parsed.program);
        let reference = offset_of(source, "s} />");

        assert!(scope.is_reassigned("s"));
        assert!(scope.resolve_initializer_before("s", reference).is_none());
        // The binding itself is still recorded; only folding it is refused.
        assert!(scope.resolve("s").is_some());
    }

    #[test]
    fn keeps_folding_a_let_that_is_never_written_to_again() {
        // The guard asks about writes, not about the keyword. Reading `let`
        // as "unsupported" would be a larger claim than the defect needs.
        let source = "let s = { p: 4 };\nconst App = () => <div sz={s} />;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::tsx()).parse();
        assert!(!parsed.fatal_error, "{:?}", parsed.diagnostics);
        let scope = DeclaratorScope::from_program(&parsed.program);
        let reference = offset_of(source, "s} />");

        assert!(!scope.is_reassigned("s"));
        assert!(scope.resolve_initializer_before("s", reference).is_some());
    }

    #[test]
    fn treats_a_member_write_as_mutation_rather_than_rebinding() {
        // `s.p = 8` leaves the binding pointing at the same object, so it is
        // not a rebinding. It stays part of the documented compile-time-value
        // contract, and reporting it here would need escape analysis this
        // module deliberately does not carry.
        let source = "const s = { p: 4 };\ns.p = 8;\nconst App = () => <div sz={s} />;";
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, source, SourceType::tsx()).parse();
        assert!(!parsed.fatal_error, "{:?}", parsed.diagnostics);
        let scope = DeclaratorScope::from_program(&parsed.program);

        assert!(!scope.is_reassigned("s"));
    }

    #[test]
    fn an_import_is_not_read_where_the_file_binds_its_name_again() {
        // Every binding form a function body can hold, each one shadowing an
        // import of the same name where it is read.
        let source = "import { a, b, c, d, e, f, g, h } from './styles';\n\
            const A = ({ a }) => <div sz={a /*a*/} />;\n\
            function B([, b]) { return b /*b*/; }\n\
            try {} catch (c) { use(c /*c*/); }\n\
            function D() { class d {} return d /*d*/; }\n\
            function E() { return e /*e*/; function e() {} }\n\
            if (x) { var f = 1; }\n\
            const F = () => f /*f*/;\n\
            const G = () => g /*g*/;\n\
            g++;\n\
            const C = () => <div sz={h /*h*/} />;";
        let (scope, _) = build_scope(source);

        for name in ["a", "b", "c", "d", "e", "f", "g"] {
            let read = offset_of(source, &format!("{name} /*{name}*/"));
            assert!(!scope.reads_only_the_import(name, read), "{name}");
        }
        assert!(scope.reads_only_the_import("h", offset_of(source, "h /*h*/")));
    }

    #[test]
    fn an_import_is_read_outside_the_scope_of_a_binding_of_its_name() {
        let source = "import { a } from './styles';\n\
            const A = () => <div sz={a /*1*/} />;\n\
            const B = ({ a }) => a;\n\
            const ids = (list) => list.map((a) => a.id);\n\
            function h({ x }) { if (x) { const a = 1; use(a); } try {} catch (a) {} return a /*2*/; }";
        let (scope, _) = build_scope(source);

        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*1*/")));
        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*2*/")));
    }

    #[test]
    fn a_closer_binding_withdraws_an_outer_declarator() {
        let source = "const card = { m: 2 };\n\
            const A = ({ card }) => card /*param*/;\n\
            function B() { try {} catch (card) { return card /*catch*/; } }\n\
            const C = () => card /*outer*/;\n\
            function D() { const card = { p: 1 }; return card /*inner*/; }";
        let (scope, source) = build_scope(source);

        assert!(scope
            .resolve_before("card", offset_of(&source, "card /*param*/"))
            .is_none());
        assert!(scope
            .resolve_before("card", offset_of(&source, "card /*catch*/"))
            .is_none());
        let outer = scope
            .resolve_before("card", offset_of(&source, "card /*outer*/"))
            .expect("the outer declarator is the binding in scope");
        assert_eq!(
            span_text(&source, outer.initializer.start, outer.initializer.end),
            "{ m: 2 }"
        );
        let inner = scope
            .resolve_before("card", offset_of(&source, "card /*inner*/"))
            .expect("an inner declarator is still resolved");
        assert_eq!(
            span_text(&source, inner.initializer.start, inner.initializer.end),
            "{ p: 1 }"
        );
    }

    #[test]
    fn every_write_that_rebinds_a_name_counts() {
        let source = "let a = {}; let b = {}; let c = {}; let d = {}; let e = {}; let f = {};\n\
            ({ a } = o);\n\
            ({ k: b } = o);\n\
            for (c of xs) {}\n\
            for (d in o) {}\n\
            e++;\n\
            for (let i = 0; i < 1; i++) {}";
        let (scope, _) = build_scope(source);

        for name in ["a", "b", "c", "d", "e", "i"] {
            assert!(scope.is_reassigned(name), "{name}");
        }
        assert!(!scope.is_reassigned("f"));
    }

    #[test]
    fn a_loop_binding_is_visible_only_in_its_loop() {
        let source = "import { a } from './styles';\n\
            for (const a of xs) { use(a /*of*/); }\n\
            for (const a in o) { use(a /*in*/); }\n\
            for (let a = 0; a < 1; a++) { use(a /*for*/); }\n\
            const A = () => a /*after*/;";
        let (scope, _) = build_scope(source);

        for read in ["a /*of*/", "a /*in*/", "a /*for*/"] {
            assert!(
                !scope.reads_only_the_import("a", offset_of(source, read)),
                "{read}"
            );
        }
        // `a++` in the third loop writes the name, so the whole file refuses it;
        // the scope rule alone is asked on a name the file never writes.
        let source = "import { a } from './styles';\n\
            for (const a of xs) { use(a); }\n\
            for (const a in o) { use(a); }\n\
            const A = () => a /*after*/;";
        let (scope, _) = build_scope(source);
        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*after*/")));
    }

    #[test]
    fn a_switch_and_a_static_block_hold_their_own_declarations() {
        let source = "const card = { m: 2 };\n\
            function A(k) { switch (k) { case 1: const card = { p: 1 }; use(card /*case*/); } return card /*after-switch*/; }\n\
            class X { static { const card = { p: 3 }; use(card /*static*/); } }\n\
            const B = () => card /*after-static*/;";
        let (scope, source) = build_scope(source);
        let initializer_at = |read: &str| {
            let entry = scope
                .resolve_before("card", offset_of(&source, read))
                .expect("a declarator is in scope");
            span_text(&source, entry.initializer.start, entry.initializer.end).to_owned()
        };

        assert_eq!(initializer_at("card /*case*/"), "{ p: 1 }");
        assert_eq!(initializer_at("card /*after-switch*/"), "{ m: 2 }");
        assert_eq!(initializer_at("card /*static*/"), "{ p: 3 }");
        assert_eq!(initializer_at("card /*after-static*/"), "{ m: 2 }");
    }

    #[test]
    fn a_type_binds_no_value() {
        let source = "import { a } from './styles';\n\
            interface I { r(a: number): void }\n\
            type T = { r: (a: string) => void };\n\
            const K = class a {};\n\
            const A = () => a /*read*/;";
        let (scope, _) = build_scope(source);

        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*read*/")));
    }

    #[test]
    fn a_type_parameter_binds_no_value() {
        let source = "import { a } from './styles';\n\
            const card = { m: 2 };\n\
            function f<a, card>() { return [a /*fn*/, card /*card*/]; }\n\
            class K<a> { r<a>() { return a /*method*/; } }";
        let (scope, _) = build_scope(source);

        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*fn*/")));
        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*method*/")));
        assert!(scope
            .resolve_initializer_before("card", offset_of(source, "card /*card*/"))
            .is_some());
    }

    #[test]
    fn a_write_rebinds_the_binding_it_reaches() {
        let source = "let s = { p: 4 };\n\
            function h() { let s = 1; s = 2; }\n\
            function g() { t = 2; var t; }\n\
            let t = { p: 5 };\n\
            let u = { p: 6 };\n\
            function f() { u = { p: 8 }; }\n\
            const A = () => [s /*s*/, t /*t*/, u /*u*/];";
        let (scope, _) = build_scope(source);
        let folds = |name: &str, read: &str| {
            scope
                .resolve_initializer_before(name, offset_of(source, read))
                .is_some()
        };

        assert!(folds("s", "s /*s*/"));
        assert!(folds("t", "t /*t*/"));
        assert!(!folds("u", "u /*u*/"));
        assert!(scope.is_reassigned("s"));
        assert_eq!(scope.len(), 5);
        assert!(!scope.is_empty());
    }

    #[test]
    fn a_namespace_holds_its_own_declarations() {
        let source = "import { a } from './styles';\n\
            namespace N { const a = { p: 1 }; var b = 2; const B = () => a /*inner*/; }\n\
            const A = () => a /*read*/;";
        let (scope, _) = build_scope(source);

        assert!(scope.reads_only_the_import("a", offset_of(source, "a /*read*/")));
        // Inside, its own `a` is the one read.
        assert!(!scope.reads_only_the_import("a", offset_of(source, "a /*inner*/")));
        assert!(scope
            .resolve_initializer_before("a", offset_of(source, "a /*inner*/"))
            .is_some());
    }

    #[test]
    fn a_write_through_a_ts_wrapper_writes_the_name_it_wraps() {
        for write in ["(s as any) = 1;", "s! = 1;", "(s satisfies object) = 1;"] {
            let source = format!("let s = {{ p: 4 }};\n{write}\nconst A = () => s /*read*/;");
            let (scope, source) = build_scope(&source);
            assert!(
                scope
                    .resolve_initializer_before("s", offset_of(&source, "s /*read*/"))
                    .is_none(),
                "{write}"
            );
        }
    }

    #[test]
    fn a_scope_ends_before_its_end_offset() {
        let source = "let s = { p: 4 };\n{ let s = 1; }s = 2;\nconst A = () => s /*read*/;";
        let (scope, source) = build_scope(source);

        assert!(scope
            .resolve_initializer_before("s", offset_of(&source, "s /*read*/"))
            .is_none());
    }
}
