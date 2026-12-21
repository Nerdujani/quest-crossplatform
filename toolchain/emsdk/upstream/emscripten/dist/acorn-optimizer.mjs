#!/usr/bin/env node
import { t as __commonJSMin } from "./rolldown-runtime-CO0Nlsmt.mjs";
import { n as getLineInfo, o as types$1, r as lineBreak, t as Parser } from "./acorn-DivCK3Ps.mjs";
import { t as minify_sync } from "./main-Cjs0p6d8.mjs";
import assert from "node:assert";
import { parseArgs } from "node:util";
import * as fs from "node:fs";
// node_modules/acorn-import-phases/src/index.js
var import_plugin = (/* @__PURE__ */ __commonJSMin(((exports) => {
	/**
	* @param {{ defer?: boolean, source?: boolean }} options
	* @param {typeof import("acorn").Parser} Parser
	* @param {typeof import("acorn").tokTypes} acorn
	*/
	exports.plugin = function acornImportPhase(options, Parser, tt) {
		return class extends Parser {
			parseImport(node) {
				this._phase = null;
				const result = super.parseImport(node);
				if (this._phase) node.phase = this._phase;
				return result;
			}
			parseImportSpecifiers() {
				let phase = options.defer !== false && this.isContextual("defer") ? "defer" : options.source !== false && this.isContextual("source") ? "source" : null;
				if (!phase) return super.parseImportSpecifiers();
				const phaseId = this.parseIdent();
				if (this.isContextual("from") || this.type === tt.comma) {
					const defaultSpecifier = this.startNodeAt(phaseId.start, phaseId.loc && phaseId.loc.start);
					defaultSpecifier.local = phaseId;
					this.checkLValSimple(phaseId, 2);
					const nodes = [this.finishNode(defaultSpecifier, "ImportDefaultSpecifier")];
					if (this.eat(tt.comma)) {
						if (this.type !== tt.star && this.type !== tt.braceL) this.unexpected();
						nodes.push(...super.parseImportSpecifiers());
					}
					return nodes;
				}
				this._phase = phase;
				if (phase === "defer") {
					if (this.type !== tt.star) this.raiseRecoverable(phaseId.start, "'import defer' can only be used with namespace imports ('import defer * as identifierName from ...').");
				} else if (phase === "source") {
					if (this.type !== tt.name) this.raiseRecoverable(phaseId.start, "'import source' can only be used with direct identifier specifier imports.");
				}
				const specifiers = super.parseImportSpecifiers();
				if (phase === "source" && specifiers.some((s) => s.type !== "ImportDefaultSpecifier")) this.raiseRecoverable(phaseId.start, `'import source' can only be used with direct identifier specifier imports ('import source identifierName from ...').`);
				return specifiers;
			}
			parseExprImport(forNew) {
				const node = super.parseExprImport(forNew);
				if (node.type === "MetaProperty" && (node.property.name === "defer" || node.property.name === "source")) {
					if (this.type === tt.parenL) {
						const dynImport = this.parseDynamicImport(this.startNodeAt(node.start, node.loc && node.loc.start));
						dynImport.phase = node.property.name;
						return dynImport;
					} else this.raiseRecoverable(node.start, `'import.${node.property.name}' can only be used in a dynamic import.`);
				}
				return node;
			}
			parseImportMeta(node) {
				this.next();
				var containsEsc = this.containsEsc;
				node.property = this.parseIdent(true);
				const { name } = node.property;
				if (name !== "meta" && name !== "defer" && name !== "source") this.raiseRecoverable(node.property.start, "The only valid meta property for import is 'import.meta'");
				if (containsEsc) this.raiseRecoverable(node.start, `'import.${name}' must not contain escaped characters`);
				if (name === "meta" && this.options.sourceType !== "module" && !this.options.allowImportExportEverywhere) this.raiseRecoverable(node.start, "Cannot use 'import.meta' outside a module");
				return this.finishNode(node, "MetaProperty");
			}
		};
	};
})))();
function src_default(options = {}) {
	return (Parser) => (0, import_plugin.plugin)(options, Parser, Parser.acorn ? Parser.acorn.tokTypes : types$1);
}
// tools/acorn-optimizer.mjs
const parser = Parser.extend(src_default());
function read(x) {
	return fs.readFileSync(x, "utf-8");
}
function assertAt(condition, node, message = "") {
	if (!condition) {
		if (!process.env.EMCC_DEBUG_SAVE) message += " (use EMCC_DEBUG_SAVE=1 to preserve temporary inputs)";
		let err = new Error(message);
		err["loc"] = getLineInfo(input, node.start);
		throw err;
	}
}
function visitChildren(node, c) {
	if (node.type === "EmptyStatement") return;
	function maybeChild(child) {
		if (typeof child?.type === "string") {
			c(child);
			return true;
		}
		return false;
	}
	for (const child of Object.values(node)) if (!maybeChild(child)) {
		if (Array.isArray(child)) child.forEach(maybeChild);
	}
}
function simpleWalk(node, cs) {
	visitChildren(node, (child) => simpleWalk(child, cs));
	if (node.type in cs) cs[node.type](node);
}
function fullWalk(node, c, pre) {
	if (pre?.(node) !== false) {
		visitChildren(node, (child) => fullWalk(child, c, pre));
		c(node);
	}
}
function recursiveWalk(node, cs) {
	(function c(node) {
		if (!(node.type in cs)) visitChildren(node, (child) => recursiveWalk(child, cs));
		else cs[node.type](node, c);
	})(node);
}
function emptyOut(node) {
	node.type = "EmptyStatement";
}
function setLiteralValue(item, value) {
	item.value = value;
	item.raw = null;
}
function isLiteralString(node) {
	return node.type === "Literal" && typeof node.value === "string";
}
function dump(node) {
	console.log(JSON.stringify(node, null, " "));
}
function walkPattern(node, onExpr, onBoundIdent) {
	recursiveWalk(node, {
		AssignmentPattern(node, c) {
			c(node.left);
			onExpr(node.right);
		},
		Property(node, c) {
			if (node.computed) onExpr(node.key);
			c(node.value);
		},
		Identifier({ name }) {
			onBoundIdent(name);
		}
	});
}
function hasSideEffects(node) {
	let has = false;
	fullWalk(node, (node) => {
		switch (node.type) {
			case "ExpressionStatement":
				if (node.directive) has = true;
				break;
			case "Literal":
			case "Identifier":
			case "UnaryExpression":
			case "BinaryExpression":
			case "LogicalExpression":
			case "ConditionalExpression":
			case "VariableDeclaration":
			case "VariableDeclarator":
			case "ObjectExpression":
			case "Property":
			case "SpreadElement":
			case "BlockStatement":
			case "ArrayExpression":
			case "EmptyStatement": break;
			case "MemberExpression":
				if (node.object.type !== "Identifier" || node.object.name !== "Math") has = true;
				break;
			case "NewExpression":
				if (node.callee.type === "Identifier") {
					const name = node.callee.name;
					if (name === "TextDecoder" || name === "ArrayBuffer" || name === "Int8Array" || name === "Uint8Array" || name === "Int16Array" || name === "Uint16Array" || name === "Int32Array" || name === "Uint32Array" || name === "Float32Array" || name === "Float64Array") break;
				}
				has = true;
				break;
			default: has = true;
		}
	}, (node) => ![
		"FunctionDeclaration",
		"FunctionExpression",
		"ArrowFunctionExpression"
	].includes(node.type));
	return has;
}
function JSDCE(ast, aggressive) {
	function iteration() {
		let removed = 0;
		const scopes = [/* @__PURE__ */ new Map()];
		function ensureData(scope, name) {
			let data = scope.get(name);
			if (!data) {
				data = {
					def: 0,
					use: 0,
					param: 0
				};
				scope.set(name, data);
			}
			return data;
		}
		function cleanUp(ast, names) {
			recursiveWalk(ast, {
				ForStatement(node, c) {
					visitChildren(node, c);
					if (node.init?.type === "EmptyStatement") node.init = null;
				},
				ForInStatement(node, c) {
					c(node.right);
					c(node.body);
				},
				ForOfStatement(node, c) {
					c(node.right);
					c(node.body);
				},
				VariableDeclaration(node, _c) {
					let removedHere = 0;
					node.declarations = node.declarations.filter((node) => {
						assert(node.type === "VariableDeclarator");
						let keep = node.init && hasSideEffects(node.init);
						walkPattern(node.id, (value) => {
							keep ||= hasSideEffects(value);
						}, (boundName) => {
							keep ||= !names.has(boundName);
						});
						if (!keep) removedHere = 1;
						return keep;
					});
					removed += removedHere;
					if (node.declarations.length === 0) emptyOut(node);
				},
				ExpressionStatement(node, _c) {
					if (aggressive && !hasSideEffects(node)) {
						emptyOut(node);
						removed++;
					}
				},
				FunctionDeclaration(node, _c) {
					if (names.has(node.id.name)) {
						removed++;
						emptyOut(node);
						return;
					}
				},
				FunctionExpression() {},
				ArrowFunctionExpression() {}
			});
		}
		function handleFunction(node, c, defun) {
			if (defun) ensureData(scopes.at(-1), node.id.name).def = 1;
			const scope = /* @__PURE__ */ new Map();
			scopes.push(scope);
			for (const param of node.params) walkPattern(param, c, (name) => {
				const data = ensureData(scope, name);
				data.def = 1;
				data.param = 1;
			});
			c(node.body);
			const ownName = defun ? node.id.name : "";
			const names = /* @__PURE__ */ new Set();
			for (const [name, data] of scopes.pop()) {
				if (name === ownName) continue;
				if (data.use && !data.def) {
					ensureData(scopes.at(-1), name).use = 1;
					continue;
				}
				if (data.def && !data.use && !data.param) names.add(name);
			}
			cleanUp(node.body, names);
		}
		recursiveWalk(ast, {
			VariableDeclarator(node, c) {
				walkPattern(node.id, c, (name) => {
					ensureData(scopes.at(-1), name).def = 1;
				});
				if (node.init) c(node.init);
			},
			Property(node, c) {
				if (node.computed) c(node.key);
				c(node.value);
			},
			MemberExpression(node, c) {
				c(node.object);
				if (node.computed) c(node.property);
			},
			FunctionDeclaration(node, c) {
				handleFunction(node, c, true);
			},
			FunctionExpression(node, c) {
				handleFunction(node, c);
			},
			ArrowFunctionExpression(node, c) {
				handleFunction(node, c);
			},
			Identifier(node, _c) {
				const name = node.name;
				ensureData(scopes.at(-1), name).use = 1;
			},
			ExportDefaultDeclaration(node, c) {
				const name = node.declaration.id.name;
				ensureData(scopes.at(-1), name).use = 1;
				c(node.declaration);
			},
			ExportNamedDeclaration(node, c) {
				if (node.declaration) {
					if (node.declaration.type == "FunctionDeclaration") {
						const name = node.declaration.id.name;
						ensureData(scopes.at(-1), name).use = 1;
					} else {
						assert(node.declaration.type == "VariableDeclaration");
						for (const decl of node.declaration.declarations) {
							const name = decl.id.name;
							ensureData(scopes.at(-1), name).use = 1;
						}
					}
					c(node.declaration);
				} else for (const specifier of node.specifiers) {
					const name = specifier.local.name;
					ensureData(scopes.at(-1), name).use = 1;
				}
			}
		});
		const scope = scopes.pop();
		assert(scopes.length === 0);
		const names = /* @__PURE__ */ new Set();
		for (const [name, data] of scope) if (data.def && !data.use) {
			assert(!data.param);
			names.add(name);
		}
		cleanUp(ast, names);
		return removed;
	}
	while (iteration() && aggressive);
}
function AJSDCE(ast) {
	JSDCE(ast, true);
}
function isWasmImportsAssign(node) {
	if (node.type === "AssignmentExpression" && node.left.name == "wasmImports" && node.right.type == "ObjectExpression") return true;
	return node.type === "VariableDeclaration" && node.declarations.length === 1 && node.declarations[0].id.name === "wasmImports" && node.declarations[0].init && node.declarations[0].init.type === "ObjectExpression";
}
function getWasmImportsValue(node) {
	if (node.declarations) return node.declarations[0].init;
	else return node.right;
}
function isImportFromWasm(node) {
	return node.type === "ImportDeclaration" && !node.phase && isLiteralString(node.source) && node.source.value.endsWith(".wasm");
}
function isExportSpecifierList(node) {
	return node.type === "ExportNamedDeclaration" && !node.declaration && !node.source;
}
function isExportUse(node) {
	return node.type === "MemberExpression" && node.object.type === "Identifier" && isLiteralString(node.property) && (node.object.name === "wasmExports" || node.object.name === "origExports");
}
function getExportOrModuleUseName(node) {
	return node.property.value;
}
function isModuleUse(node) {
	return node.type === "MemberExpression" && node.object.type === "Identifier" && node.object.name === "Module" && isLiteralString(node.property);
}
function applyImportAndExportNameChanges(ast) {
	const mapping = extraInfo.mapping;
	fullWalk(ast, (node) => {
		if (isWasmImportsAssign(node)) getWasmImportsValue(node).properties.forEach((item) => {
			if (mapping[item.key.name]) item.key.name = mapping[item.key.name];
		});
		else if (node.type === "AssignmentExpression") {
			const value = node.right;
			if (isExportUse(value)) {
				const name = value.property.value;
				if (mapping[name]) setLiteralValue(value.property, mapping[name]);
			}
		} else if (node.type === "CallExpression" && isExportUse(node.callee)) {
			const callee = node.callee;
			const name = callee.property.value;
			if (mapping[name]) setLiteralValue(callee.property, mapping[name]);
		} else if (isExportUse(node)) {
			const prop = node.property;
			const name = prop.value;
			if (mapping[name]) setLiteralValue(prop, mapping[name]);
		} else if (isImportFromWasm(node)) node.specifiers.forEach((spec) => {
			const newName = mapping[spec.imported.name];
			if (newName) spec.imported = makeIdentifier(newName);
		});
		else if (isExportSpecifierList(node)) node.specifiers.forEach((spec) => {
			const newName = mapping[spec.exported.name];
			if (newName) spec.exported = makeIdentifier(newName);
		});
	});
}
function isStaticDynCall(node) {
	return node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "dynCall" && isLiteralString(node.arguments[0]);
}
function getStaticDynCallName(node) {
	return "dynCall_" + node.arguments[0].value;
}
function isDynamicDynCall(node) {
	return node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "dynCall" && !isLiteralString(node.arguments[0]) || isLiteralString(node) && node.value === "dynCall_";
}
function emitDCEGraph(ast) {
	const imports = [];
	const defuns = [];
	const dynCallNames = [];
	const nameToGraphName = /* @__PURE__ */ new Map();
	const modulePropertyToGraphName = /* @__PURE__ */ new Map();
	const exportNameToGraphName = /* @__PURE__ */ new Map();
	let foundWasmImportsAssign = false;
	let foundMinimalRuntimeExports = false;
	const wasmExportLocals = /* @__PURE__ */ new Set();
	function saveAsmExport(name, asmName) {
		const graphName = getGraphName(name, "export");
		nameToGraphName.set(name, graphName);
		modulePropertyToGraphName.set(name, graphName);
		exportNameToGraphName.set(asmName, graphName);
		if (name.startsWith("dynCall_")) dynCallNames.push(graphName);
	}
	var specialScopes = 0;
	fullWalk(ast, (node) => {
		if (isWasmImportsAssign(node)) {
			getWasmImportsValue(node).properties.forEach((item) => {
				let value = item.value;
				if (value.type === "Literal" || value.type === "FunctionExpression") return;
				if (value.type === "LogicalExpression") value = value.left;
				assertAt(value.type === "Identifier", value);
				const nativeName = item.key.type == "Literal" ? item.key.value : item.key.name;
				assert(nativeName);
				imports.push([value.name, nativeName]);
			});
			foundWasmImportsAssign = true;
			emptyOut(node);
		} else if (isImportFromWasm(node)) {
			node.specifiers.forEach((spec) => {
				const jsName = spec.local.name;
				const asmName = spec.imported.name;
				const graphName = exportNameToGraphName.get(asmName);
				if (graphName) nameToGraphName.set(jsName, graphName);
				else saveAsmExport(jsName, asmName);
				wasmExportLocals.add(jsName);
			});
			foundWasmImportsAssign = true;
			emptyOut(node);
		} else if (isExportSpecifierList(node)) {
			const importEdges = node.specifiers.filter((spec) => spec.local !== spec.exported && !wasmExportLocals.has(spec.local.name));
			if (importEdges.length) {
				importEdges.forEach((spec) => imports.push([spec.local.name, spec.exported.name]));
				foundWasmImportsAssign = true;
				emptyOut(node);
			}
		} else if (node.type === "AssignmentExpression") {
			const target = node.left;
			if (isExportUse(target)) emptyOut(node);
		} else if (node.type === "VariableDeclaration") {
			if (node.declarations.length === 1) {
				const item = node.declarations[0];
				const name = item.id.name;
				const value = item.init;
				if (value && isExportUse(value)) {
					saveAsmExport(name, getExportOrModuleUseName(value));
					emptyOut(node);
				} else if (value && value.type === "AssignmentExpression") {
					const assigned = value.left;
					if (isModuleUse(assigned) && getExportOrModuleUseName(assigned) === name) {
						let found = 0;
						let asmName;
						fullWalk(value.right, (node) => {
							if (isExportUse(node)) {
								found++;
								asmName = getExportOrModuleUseName(node);
							}
						});
						if (found === 1) {
							saveAsmExport(name, asmName);
							emptyOut(node);
							return;
						}
						if (value.right.type === "Literal") {
							assertAt(typeof value.right.value === "number", value.right);
							emptyOut(node);
						}
					}
				}
			}
			if (!node.declarations.reduce((hasInit, decl) => hasInit || !!decl.init, false)) emptyOut(node);
		} else if (node.type === "FunctionDeclaration") {
			const name = node.id.name;
			if (name == "assignWasmExports" && node.params.length === 1 && node.params[0].type === "Identifier" && node.params[0].name === "wasmExports") {
				const body = node.body.body;
				assert(!foundMinimalRuntimeExports);
				foundMinimalRuntimeExports = true;
				for (let i = 0; i < body.length; i++) {
					const item = body[i];
					if (item.type === "ExpressionStatement" && item.expression.type === "AssignmentExpression" && item.expression.operator === "=" && item.expression.left.type === "Identifier" && item.expression.right.type === "MemberExpression" && item.expression.right.object.type === "Identifier" && item.expression.right.object.name === "wasmExports" && item.expression.right.property.type === "Literal") {
						const name = item.expression.left.name;
						const asmName = item.expression.right.property.value;
						saveAsmExport(name, asmName);
						emptyOut(item);
					}
				}
			} else if (!specialScopes) {
				defuns.push(node);
				nameToGraphName.set(name, getGraphName(name, "defun"));
				emptyOut(node);
			}
		} else if (node.type === "ArrowFunctionExpression") {
			assert(specialScopes > 0);
			specialScopes--;
		} else if (node.type === "Property" && node.method) {
			assert(specialScopes > 0);
			specialScopes--;
		}
	}, (node) => {
		if (node.type === "ArrowFunctionExpression" || node.type === "Property" && node.method) specialScopes++;
	});
	assert(specialScopes === 0);
	assert(foundWasmImportsAssign, "could not find the assignment to \"wasmImports\". perhaps --pre-js or --post-js code moved it out of the global scope? (things like that should be done after emcc runs, as they do not need to be run through the optimizer which is the special thing about --pre-js/--post-js code)");
	if (extraInfo) for (const exp of extraInfo.exports) saveAsmExport(exp[0], exp[1]);
	function getGraphName(name, what) {
		return "emcc$" + what + "$" + name;
	}
	const infos = /* @__PURE__ */ new Map();
	for (const [jsName, nativeName] of imports) {
		const name = getGraphName(jsName, "import");
		const info = {
			name,
			import: ["env", nativeName],
			reaches: /* @__PURE__ */ new Set()
		};
		infos.set(name, info);
		const graphName = nameToGraphName.get(jsName);
		if (graphName) info.reaches.add(graphName);
	}
	for (const [e, name] of exportNameToGraphName) infos.set(name, {
		name,
		export: e,
		reaches: /* @__PURE__ */ new Set()
	});
	function visitNode(node, defunInfo) {
		let reached;
		if (node.type === "Identifier") reached = nameToGraphName.get(node.name);
		else if (isModuleUse(node)) reached = modulePropertyToGraphName.get(getExportOrModuleUseName(node));
		else if (isStaticDynCall(node)) reached = getGraphName(getStaticDynCallName(node), "export");
		else if (isDynamicDynCall(node)) reached = dynCallNames;
		else if (isExportUse(node)) {
			const name = getExportOrModuleUseName(node);
			const graphName = exportNameToGraphName.get(name);
			if (graphName) infos.get(graphName).root = true;
			return;
		}
		if (reached) {
			function addReach(reached) {
				if (defunInfo) defunInfo.reaches.add(reached);
				else {
					const info = infos.get(reached);
					if (info) info.root = true;
					else trace("metadce: missing declaration for " + reached);
				}
			}
			if (typeof reached === "string") addReach(reached);
			else reached.forEach(addReach);
		}
	}
	defuns.forEach((defun) => {
		const name = getGraphName(defun.id.name, "defun");
		const info = {
			name,
			reaches: /* @__PURE__ */ new Set()
		};
		infos.set(name, info);
		fullWalk(defun.body, (node) => visitNode(node, info));
	});
	fullWalk(ast, (node) => visitNode(node, null));
	const graph = Array.from(infos.values()).sort((info1, info2) => info1.name > info2.name ? 1 : -1);
	for (const info of graph) info.reaches = Array.from(info.reaches).sort();
	dump(graph);
}
function applyDCEGraphRemovals(ast) {
	const unusedExports = new Set(extraInfo.unusedExports);
	const unusedImports = new Set(extraInfo.unusedImports);
	const foundUnusedImports = /* @__PURE__ */ new Set();
	const foundUnusedExports = /* @__PURE__ */ new Set();
	trace("unusedExports:", unusedExports);
	trace("unusedImports:", unusedImports);
	fullWalk(ast, (node) => {
		if (isWasmImportsAssign(node)) {
			const assignedObject = getWasmImportsValue(node);
			assignedObject.properties = assignedObject.properties.filter((item) => {
				const name = item.key.name;
				const value = item.value;
				if (unusedImports.has(name)) {
					foundUnusedImports.add(name);
					return hasSideEffects(value);
				}
				return true;
			});
		} else if (isImportFromWasm(node)) node.specifiers = node.specifiers.filter((spec) => {
			if (unusedExports.has(spec.imported.name)) {
				foundUnusedExports.add(spec.imported.name);
				return false;
			}
			return true;
		});
		else if (isExportSpecifierList(node)) node.specifiers = node.specifiers.filter((spec) => {
			if (unusedImports.has(spec.exported.name)) {
				foundUnusedImports.add(spec.exported.name);
				return false;
			}
			return true;
		});
		else if (node.type === "ExpressionStatement") {
			let expr = node.expression;
			if (expr.type == "AssignmentExpression" && expr.right.type == "AssignmentExpression") expr = expr.right;
			if (expr.operator === "=" && expr.left.type === "Identifier" && isExportUse(expr.right)) {
				const export_name = getExportOrModuleUseName(expr.right);
				if (unusedExports.has(export_name)) {
					emptyOut(node);
					foundUnusedExports.add(export_name);
				}
			}
		}
	});
	for (const i of unusedImports) assert(foundUnusedImports.has(i), "unused import not found: " + i);
	for (const e of unusedExports) assert(foundUnusedExports.has(e), "unused export not found: " + e);
}
function createLiteral(value) {
	return {
		type: "Literal",
		value,
		raw: "" + value
	};
}
function makeIdentifier(name) {
	return {
		type: "Identifier",
		name
	};
}
function makeCallExpression(node, name, args) {
	Object.assign(node, {
		type: "CallExpression",
		callee: makeIdentifier(name),
		arguments: args
	});
}
function isEmscriptenHEAP(name) {
	switch (name) {
		case "HEAP8":
		case "HEAPU8":
		case "HEAP16":
		case "HEAPU16":
		case "HEAP32":
		case "HEAPU32":
		case "HEAP64":
		case "HEAPU64":
		case "HEAPF32":
		case "HEAPF64": return true;
		default: return false;
	}
}
const littleEndianHelper = {
	HEAP16: {
		width: 2,
		load: "LE_HEAP_LOAD_I16",
		store: "LE_HEAP_STORE_I16"
	},
	HEAPU16: {
		width: 2,
		load: "LE_HEAP_LOAD_U16",
		store: "LE_HEAP_STORE_U16"
	},
	HEAP32: {
		width: 4,
		load: "LE_HEAP_LOAD_I32",
		store: "LE_HEAP_STORE_I32"
	},
	HEAPU32: {
		width: 4,
		load: "LE_HEAP_LOAD_U32",
		store: "LE_HEAP_STORE_U32"
	},
	HEAP64: {
		width: 8,
		load: "LE_HEAP_LOAD_I64",
		store: "LE_HEAP_STORE_I64"
	},
	HEAPU64: {
		width: 8,
		load: "LE_HEAP_LOAD_U64",
		store: "LE_HEAP_STORE_U64"
	},
	HEAPF32: {
		width: 4,
		load: "LE_HEAP_LOAD_F32",
		store: "LE_HEAP_STORE_F32"
	},
	HEAPF64: {
		width: 8,
		load: "LE_HEAP_LOAD_F64",
		store: "LE_HEAP_STORE_F64"
	}
};
function littleEndianHeap(ast) {
	recursiveWalk(ast, {
		FunctionDeclaration(node, c) {
			if (!(node.id.type === "Identifier" && (node.id.name.startsWith("LE_HEAP") || node.id.name.startsWith("LE_ATOMICS_")))) c(node.body);
		},
		VariableDeclarator(node, c) {
			if (!(node.id.type === "Identifier" && node.id.name.startsWith("LE_ATOMICS_"))) {
				c(node.id);
				if (node.init) c(node.init);
			}
		},
		AssignmentExpression(node, c) {
			const target = node.left;
			const value = node.right;
			c(value);
			const heap = isHEAPAccess(target);
			const growHeap = isGrowHEAPAccess(target);
			if (heap) {
				const idx = target.property;
				const helper = littleEndianHelper[heap];
				if (helper) makeCallExpression(node, helper.store, [multiply(idx, helper.width), value]);
			} else if (growHeap) {
				const idx = target.property;
				const helper = littleEndianHelper[growHeap];
				if (helper) makeCallExpression(node, helper.store, [makeSequence(makeCallGrowMemViews(), multiply(idx, helper.width)), value]);
			} else c(target);
		},
		CallExpression(node, c) {
			if (node.arguments) for (var a of node.arguments) c(a);
			if (node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier" && node.callee.object.name === "Atomics" && !node.callee.computed) makeCallExpression(node, "LE_ATOMICS_" + node.callee.property.name.toUpperCase(), node.arguments);
			else c(node.callee);
		},
		MemberExpression(node, c) {
			c(node.property);
			const heap = isHEAPAccess(node);
			const growHeap = isGrowHEAPAccess(node);
			if (heap) {
				const idx = node.property;
				const helper = littleEndianHelper[heap];
				if (helper) makeCallExpression(node, helper.load, [multiply(idx, helper.width)]);
			} else if (growHeap) {
				const idx = node.property;
				const helper = littleEndianHelper[growHeap];
				if (helper) makeCallExpression(node, helper.load, [makeSequence(makeCallGrowMemViews(), multiply(idx, helper.width))]);
			} else c(node.object);
		}
	});
}
function growableHeap(ast) {
	recursiveWalk(ast, {
		ExportNamedDeclaration() {},
		FunctionDeclaration(node, c) {
			if (!(node.id.type === "Identifier" && (node.id.name === "growMemViews" || node.id.name === "updateMemoryViews" || node.id.name === "LE_HEAP_UPDATE"))) c(node.body);
		},
		AssignmentExpression(node, c) {
			if (node.left.type !== "Identifier") c(node.left);
			c(node.right);
		},
		VariableDeclarator(node, c) {
			if (node.init) c(node.init);
		},
		Identifier(node) {
			if (isEmscriptenHEAP(node.name)) Object.assign(node, makeSequence(makeCallGrowMemViews(), { ...node }));
		}
	});
}
function makeCallGrowMemViews() {
	return {
		type: "CallExpression",
		callee: {
			type: "Identifier",
			name: "growMemViews"
		},
		arguments: []
	};
}
function makeSequence(...expressions) {
	return {
		type: "SequenceExpression",
		expressions
	};
}
function unsignPointers(ast) {
	function isHeap(name) {
		return isEmscriptenHEAP(name) || name === "heap" || name === "HEAP";
	}
	function unsign(node) {
		if (node.type === "BinaryExpression") {
			if (node.operator === ">>") {
				node.operator = ">>>";
				return node;
			}
		}
		return {
			type: "BinaryExpression",
			left: node,
			operator: ">>>",
			right: {
				type: "Literal",
				value: 0
			}
		};
	}
	fullWalk(ast, (node) => {
		if (node.type === "MemberExpression") {
			if (node.object.type === "Identifier" && isHeap(node.object.name) && node.computed) node.property = unsign(node.property);
		} else if (node.type === "CallExpression") {
			if (node.callee.type === "MemberExpression" && node.callee.object.type === "Identifier" && isHeap(node.callee.object.name) && !node.callee.computed) {
				if (node.callee.property.name === "set") {
					if (node.arguments.length >= 2) node.arguments[1] = unsign(node.arguments[1]);
				} else if (node.callee.property.name === "subarray") {
					if (node.arguments.length >= 1) {
						node.arguments[0] = unsign(node.arguments[0]);
						if (node.arguments.length >= 2) node.arguments[1] = unsign(node.arguments[1]);
					}
				} else if (node.callee.property.name === "copyWithin") {
					node.arguments[0] = unsign(node.arguments[0]);
					node.arguments[1] = unsign(node.arguments[1]);
					if (node.arguments.length >= 3) node.arguments[2] = unsign(node.arguments[2]);
				}
			}
		}
	});
}
function isHEAPAccess(node) {
	return node.type === "MemberExpression" && node.object.type === "Identifier" && node.computed && isEmscriptenHEAP(node.object.name) && node.object.name;
}
function isGrowHEAPAccess(node) {
	if (node.type !== "MemberExpression" || !node.computed) return false;
	const obj = node.object;
	return obj.type === "SequenceExpression" && obj.expressions.length === 2 && obj.expressions[0].type === "CallExpression" && obj.expressions[0].callee.type === "Identifier" && obj.expressions[0].callee.name === "growMemViews" && obj.expressions[1].type === "Identifier" && isEmscriptenHEAP(obj.expressions[1].name) && obj.expressions[1].name;
}
function asanifyTransform(node, action) {
	makeCallExpression(node.property, "_asan_js_check_index", [
		{ ...node.object },
		{ ...node.property },
		makeIdentifier(action)
	]);
}
function asanify(ast) {
	recursiveWalk(ast, {
		FunctionDeclaration(node, c) {
			if (node.id.type === "Identifier" && node.id.name === "establishStackSpace") {} else c(node.body);
		},
		AssignmentExpression(node, c) {
			const target = node.left;
			const value = node.right;
			c(value);
			if (isHEAPAccess(target)) asanifyTransform(target, "___asan_storeN");
			else c(target);
		},
		MemberExpression(node, c) {
			c(node.property);
			if (!isHEAPAccess(node)) c(node.object);
			else asanifyTransform(node, "___asan_loadN");
		}
	});
}
function multiply(value, by) {
	return {
		type: "BinaryExpression",
		left: value,
		operator: "*",
		right: createLiteral(by)
	};
}
function safeHeapTransform(node, action) {
	makeCallExpression(node.property, "SAFE_HEAP_INDEX", [
		{ ...node.object },
		{ ...node.property },
		createLiteral(action)
	]);
}
function safeHeap(ast) {
	recursiveWalk(ast, {
		AssignmentExpression(node, c) {
			const target = node.left;
			const value = node.right;
			c(value);
			if (isHEAPAccess(target)) safeHeapTransform(target, "storing");
			else c(target);
		},
		MemberExpression(node, c) {
			c(node.property);
			if (!isHEAPAccess(node)) c(node.object);
			else safeHeapTransform(node, "loading");
		}
	});
}
const RESERVED = /* @__PURE__ */ new Set([
	"do",
	"if",
	"in",
	"for",
	"new",
	"try",
	"var",
	"env",
	"let",
	"case",
	"else",
	"enum",
	"void",
	"this",
	"void",
	"with"
]);
const VALID_MIN_INITS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$";
const VALID_MIN_LATERS = VALID_MIN_INITS + "0123456789";
const minifiedNames = [];
const minifiedState = [0];
function ensureMinifiedNames(n) {
	while (minifiedNames.length < n + 1) {
		let name = VALID_MIN_INITS[minifiedState[0]];
		for (let i = 1; i < minifiedState.length; i++) name += VALID_MIN_LATERS[minifiedState[i]];
		if (!RESERVED.has(name)) minifiedNames.push(name);
		let i = 0;
		while (true) {
			minifiedState[i]++;
			if (minifiedState[i] < (i === 0 ? VALID_MIN_INITS : VALID_MIN_LATERS).length) break;
			minifiedState[i] = 0;
			i++;
			if (i === minifiedState.length) minifiedState.push(-1);
		}
	}
}
function minifyLocals(ast) {
	assert(extraInfo?.globals);
	for (const fun of ast.body) {
		if (fun.type !== "FunctionDeclaration") continue;
		const localNames = /* @__PURE__ */ new Set();
		for (const param of fun.params) localNames.add(param.name);
		simpleWalk(fun, { VariableDeclaration(node, _c) {
			for (const dec of node.declarations) localNames.add(dec.id.name);
		} });
		function isLocalName(name) {
			return localNames.has(name);
		}
		const newNames = /* @__PURE__ */ new Map();
		const usedNames = /* @__PURE__ */ new Set();
		const funId = fun.id;
		fun.id = null;
		simpleWalk(fun, {
			Identifier(node, _c) {
				const name = node.name;
				if (!isLocalName(name)) {
					const minified = extraInfo.globals[name];
					if (minified) {
						newNames.set(name, minified);
						usedNames.add(minified);
					}
				}
			},
			CallExpression(node, _c) {
				if (node.callee.type === "Identifier") assertAt(!isLocalName(node.callee.name), node.callee, "cannot call a local");
			}
		});
		let nextMinifiedName = 0;
		function getNextMinifiedName() {
			while (true) {
				ensureMinifiedNames(nextMinifiedName);
				const minified = minifiedNames[nextMinifiedName++];
				if (!usedNames.has(minified) && !isLocalName(minified)) return minified;
			}
		}
		for (const param of fun.params) {
			const minified = getNextMinifiedName();
			newNames.set(param.name, minified);
			param.name = minified;
		}
		const labelNames = /* @__PURE__ */ new Map();
		let nextMinifiedLabel = 0;
		function getNextMinifiedLabel() {
			ensureMinifiedNames(nextMinifiedLabel);
			return minifiedNames[nextMinifiedLabel++];
		}
		recursiveWalk(fun, {
			Identifier(node) {
				const name = node.name;
				if (newNames.has(name)) node.name = newNames.get(name);
				else if (isLocalName(name)) {
					const minified = getNextMinifiedName();
					newNames.set(name, minified);
					node.name = minified;
				}
			},
			LabeledStatement(node, c) {
				if (!labelNames.has(node.label.name)) labelNames.set(node.label.name, getNextMinifiedLabel());
				node.label.name = labelNames.get(node.label.name);
				c(node.body);
			},
			BreakStatement(node, _c) {
				if (node.label) node.label.name = labelNames.get(node.label.name);
			},
			ContinueStatement(node, _c) {
				if (node.label) node.label.name = labelNames.get(node.label.name);
			}
		});
		fun.id = funId;
		assert(Object.hasOwn(extraInfo.globals, fun.id.name));
		fun.id.name = extraInfo.globals[fun.id.name];
	}
}
function minifyGlobals(ast) {
	assert(ast.type === "Program" && ast.body.length === 1 && ast.body[0].type === "FunctionDeclaration" && ast.body[0].id.name === "instantiate");
	const fun = ast.body[0];
	const funId = fun.id;
	fun.id = null;
	const declared = /* @__PURE__ */ new Set();
	const ignore = /* @__PURE__ */ new Set();
	simpleWalk(fun, {
		FunctionDeclaration(node) {
			if (node.id) declared.add(node.id.name);
			for (const param of node.params) declared.add(param.name);
		},
		FunctionExpression(node) {
			for (const param of node.params) declared.add(param.name);
		},
		VariableDeclaration(node) {
			for (const decl of node.declarations) declared.add(decl.id.name);
		},
		MemberExpression(node) {
			if (!node.computed) ignore.add(node.property);
		}
	});
	let nextMinifiedName = 0;
	function getNewMinifiedName() {
		ensureMinifiedNames(nextMinifiedName);
		return minifiedNames[nextMinifiedName++];
	}
	const minified = /* @__PURE__ */ new Map();
	function minify(name) {
		if (!minified.has(name)) minified.set(name, getNewMinifiedName());
		assert(minified.get(name));
		return minified.get(name);
	}
	for (const name of declared) minify(name);
	for (const name of extraInfo.globals) {
		declared.add(name);
		minify(name);
	}
	simpleWalk(fun, { Identifier(node) {
		if (declared.has(node.name) && !ignore.has(node)) node.name = minify(node.name);
	} });
	fun.id = funId;
	suffix = "// EXTRA_INFO:" + JSON.stringify(Object.fromEntries(minified));
}
function reattachComments(ast, commentsMap, parenSpans) {
	const symbols = [];
	ast.walk({ _visit(node, descend) {
		if (node.start?.pos) {
			symbols.push(node);
			if (node.TYPE !== "Toplevel" && node.TYPE !== "SimpleStatement" && parenSpans.has(`${node.start.pos}:${node.end?.pos}`)) {
				node.needs_parens = () => false;
				const origCodegen = node._codegen;
				node._codegen = (self, output) => {
					output.with_parens(() => origCodegen(self, output));
				};
			}
		}
		descend?.call(node);
	} });
	symbols.sort((a, b) => a.start.pos - b.start.pos);
	let j = 0;
	const sortedComments = Array.from(commentsMap).sort(([a], [b]) => a - b);
	for (const [pos, comments] of sortedComments) {
		while (j < symbols.length && symbols[j].start.pos < pos) ++j;
		if (j >= symbols.length) {
			trace("dropping comments: no symbol comes after them");
			break;
		}
		if (symbols[j].start.pos != pos) {
			trace("dropping comments: not linked to any remaining AST node");
			continue;
		}
		symbols[j].start.comments_before ??= [];
		for (const comment of comments) {
			trace("reattaching comment");
			symbols[j].start.comments_before.push({
				type: comment.type == "Line" ? "comment1" : "comment2",
				value: comment.value,
				nlb: false
			});
		}
	}
}
let suffix = "";
const { values: { "closure-friendly": closureFriendly, "export-es6": exportES6, verbose, "no-print": noPrint, "minify-whitespace": minifyWhitespace, compress, outfile }, positionals: [infile, ...passes] } = parseArgs({
	options: {
		"closure-friendly": { type: "boolean" },
		"export-es6": { type: "boolean" },
		verbose: { type: "boolean" },
		"no-print": { type: "boolean" },
		"minify-whitespace": { type: "boolean" },
		compress: { type: "boolean" },
		outfile: {
			type: "string",
			short: "o"
		}
	},
	allowPositionals: true
});
function trace(...args) {
	if (verbose) console.warn(...args);
}
const input = read(infile);
const extraInfoStart = input.lastIndexOf("// EXTRA_INFO:");
let extraInfo = null;
if (extraInfoStart > 0) extraInfo = JSON.parse(input.slice(extraInfoStart + 14));
const sourceComments = /* @__PURE__ */ new Map();
const params = {
	ecmaVersion: "latest",
	sourceType: exportES6 ? "module" : "script",
	allowAwaitOutsideFunction: true,
	allowImportExportEverywhere: exportES6
};
if (closureFriendly) {
	const currentComments = [];
	Object.assign(params, {
		preserveParens: true,
		onToken(token) {
			if (currentComments.length) {
				sourceComments.set(token.start, currentComments.slice());
				currentComments.length = 0;
			}
		},
		onComment: currentComments
	});
}
const registry = {
	JSDCE,
	AJSDCE,
	applyImportAndExportNameChanges,
	emitDCEGraph,
	applyDCEGraphRemovals,
	dump,
	littleEndianHeap,
	growableHeap,
	unsignPointers,
	minifyLocals,
	asanify,
	safeHeap,
	minifyGlobals
};
let ast;
const parenSpans = /* @__PURE__ */ new Set();
try {
	ast = parser.parse(input, params);
	if (closureFriendly) fullWalk(ast, (node) => {
		if (node.type === "ParenthesizedExpression") {
			const { start, end, expression } = node;
			const exprComments = sourceComments.get(expression.start);
			if (exprComments) {
				const startComments = sourceComments.get(start);
				if (startComments) startComments.push(...exprComments);
				else sourceComments.set(start, exprComments);
				sourceComments.delete(expression.start);
			}
			delete node.expression;
			Object.assign(node, expression, {
				start,
				end
			});
			parenSpans.add(`${start}:${end}`);
		}
	});
	for (let pass of passes) {
		const resolvedPass = registry[pass];
		assert(resolvedPass, `unknown optimizer pass: ${pass}`);
		resolvedPass(ast);
	}
} catch (err) {
	if (err.loc) err.message += `
${input.split(lineBreak)[err.loc.line - 1]}\n${" ".repeat(err.loc.column)}^ ${infile}:${err.loc.line}:${err.loc.column + 1}`;
	throw err;
}
if (!noPrint) {
	const format = {
		beautify: !minifyWhitespace,
		indent_level: minifyWhitespace ? 0 : 2,
		keep_quoted_props: closureFriendly,
		wrap_func_args: false,
		comments: true,
		shorthand: true
	};
	let output;
	if (closureFriendly) {
		const { ast: terserAst } = minify_sync(ast, {
			parse: { spidermonkey: true },
			compress: false,
			mangle: false,
			format: {
				ast: true,
				code: false
			}
		});
		reattachComments(terserAst, sourceComments, parenSpans);
		output = terserAst.print_to_string(format);
	} else output = minify_sync(ast, {
		parse: { spidermonkey: true },
		compress: compress ? {
			defaults: false,
			evaluate: true,
			keep_fargs: false,
			reduce_vars: true,
			toplevel: true,
			unused: true
		} : false,
		mangle: false,
		format
	}).code;
	output += "\n";
	if (suffix) output += suffix + "\n";
	if (outfile) fs.writeFileSync(outfile, output);
	else process.stdout.write(output);
}
export {};
