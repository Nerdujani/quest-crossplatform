#!/usr/bin/env node
import { A as extraLibraryFuncs, B as warn, C as receiveI64ParamAsI53, D as debugLog, E as applySettings, F as onSettingsLoaded, H as warningOccured, I as printErr, L as readFile, M as isJsOnlySymbol, N as loadDefaultSettings, O as error, P as localFile, R as runInMacroContext, S as processMacros, T as addToCompileTimeContext, V as warnOnce, _ as defineI64Param, a as librarySymbols, b as modifyJSFunction, c as ATEXITS, d as ATMODULES, f as ATPOSTCTORS, g as POINTER_TYPE, h as POINTER_SIZE, i as extraExports, j as isDecorator, k as errorOccured, l as ATINITS, m as ATPRERUNS, n as addedLibraryItems, o as nativeAliases, p as ATPOSTRUNS, r as cDefs, s as shouldExportLibrarySymbol, t as LibraryManager, u as ATMAINS, v as indentify, w as runIfMainThread, x as preprocess, y as makeReturn64, z as timer } from "./modules-CuCqhehh.mjs";
import { a as tokenizer, i as parse } from "./acorn-DivCK3Ps.mjs";
import assert from "node:assert";
import { parseArgs } from "node:util";
import * as fs from "node:fs/promises";
// src/parseTools_legacy.mjs
/**
* @license
* Copyright 2010 The Emscripten Authors
* SPDX-License-Identifier: MIT
*/
function buildStringArray(array) {
	warn("use of legacy parseTools function: buildStringArray");
	if (array.length > 0) return "['" + array.join("','") + "']";
	else return "[]";
}
function cDefine(key) {
	warn("use of legacy parseTools function: cDefine");
	return cDefs[key];
}
function receiveI64ParamAsDouble(name) {
	warn("use of legacy parseTools function: receiveI64ParamAsDouble");
	if (WASM_BIGINT) return `${name} = Number(${name});`;
	return `var ${name} = ${name}_high * 0x100000000 + (${name}_low >>> 0);`;
}
function receiveI64ParamAsI32s(name) {
	warn("use of legacy parseTools function: receiveI64ParamAsI32s");
	if (WASM_BIGINT) return `var ${name}_low = Number(${name} & 0xffffffffn) | 0, ${name}_high = Number(${name} >> 32n) | 0;`;
	return "";
}
function makeMalloc(source, param) {
	warn("use of legacy parseTools function: makeMalloc");
	return `_malloc(${param})`;
}
const runOnMainThread = runIfMainThread;
onSettingsLoaded(() => {
	if (STRICT) return;
	const Runtime = {
		POINTER_SIZE,
		QUANTUM_SIZE: POINTER_SIZE
	};
	const STACK_ALIGN = 16;
	const POINTER_BITS = POINTER_SIZE * 8;
	const POINTER_HEAP = MEMORY64 ? "HEAP64" : "HEAP32";
	const POINTER_JS_TYPE = MEMORY64 ? "'bigint'" : "'number'";
	const POINTER_MAX = MEMORY64 ? "Number.MAX_SAFE_INTEGER" : "0xFFFFFFFF";
	const POINTER_SHIFT = MEMORY64 ? "3" : "2";
	const POINTER_WASM_TYPE = `i${POINTER_BITS}`;
	addToCompileTimeContext({
		POINTER_BITS,
		POINTER_HEAP,
		POINTER_JS_TYPE,
		POINTER_MAX,
		POINTER_SHIFT,
		POINTER_TYPE,
		POINTER_WASM_TYPE,
		Runtime,
		STACK_ALIGN,
		buildStringArray,
		cDefine,
		makeMalloc,
		receiveI64ParamAsDouble,
		receiveI64ParamAsI32s,
		runOnMainThread
	});
});
// src/jsifier.mjs
/**
* @license
* Copyright 2010 The Emscripten Authors
* SPDX-License-Identifier: MIT
*/
const CHECK_DEPS = process.env.EMCC_CHECK_DEPS;
const arrowFuncRe = /^\s*(?:async\b\s*)?(?:[$\w]+|\([^)]*\))\s*=>/;
const regularFuncRe = /^(\s*(?:async\s+)?)function(?:\s+[$\w]+)?\s*\(/;
const proxiedFunctionTable = [];
function mangleCSymbolName(f) {
	if (f === "__main_argc_argv") f = "main";
	return f[0] == "$" ? f.slice(1) : "_" + f;
}
function escapeJSONKey(x) {
	if (/^[\d\w_]+$/.exec(x) || x[0] === "\"" || x[0] === "'") return x;
	assert(!x.includes("'"), "cannot have internal single quotes in keys: " + x);
	return "'" + x + "'";
}
function stringifyWithFunctions(obj) {
	if (typeof obj === "function") return obj.toString();
	if (obj === null || typeof obj !== "object") return JSON.stringify(obj);
	if (Array.isArray(obj)) return "[" + obj.map(stringifyWithFunctions).join(",") + "]";
	const builtinContainers = runInMacroContext("[Map, Set, WeakMap, WeakSet]", { filename: "<internal>" });
	for (const container of builtinContainers) if (obj instanceof container) {
		const className = container.name;
		assert(!obj.size, `cannot stringify ${className} with data`);
		return `new ${className}`;
	}
	var rtn = "{\n";
	for (const [key, value] of Object.entries(obj)) {
		var str = stringifyWithFunctions(value);
		if (typeof value === "function" && (str.startsWith(key) || str.startsWith("async " + key))) rtn += str + ",\n";
		else rtn += `${escapeJSONKey(key)}:${str},\n`;
	}
	return rtn + "}";
}
function isDefined(symName) {
	if (WASM_EXPORTS.has(symName) || SIDE_MODULE_EXPORTS.has(symName)) return true;
	if (symName == "__main_argc_argv" && SIDE_MODULE_EXPORTS.has("main")) return true;
	if (MAIN_MODULE && symName.startsWith("invoke_")) return true;
	return false;
}
const transitiveDepsCache = /* @__PURE__ */ new Map();
function getTransitiveDeps(symbol) {
	let result = transitiveDepsCache.get(symbol);
	if (result) return result;
	const transitiveDeps = /* @__PURE__ */ new Set();
	const seen = /* @__PURE__ */ new Set();
	const toVisit = [symbol];
	while (toVisit.length) {
		const sym = toVisit.pop();
		if (!seen.has(sym)) {
			const cached = transitiveDepsCache.get(sym);
			let deps = cached;
			if (!deps) {
				deps = LibraryManager.symbols.get(sym)?.deps ?? [];
				deps = deps.filter((d) => typeof d === "string");
			}
			for (const dep of deps) if (!transitiveDeps.has(dep)) {
				debugLog(`adding dependency ${symbol} -> ${dep}`);
				transitiveDeps.add(dep);
				if (!cached) toVisit.push(dep);
			}
			seen.add(sym);
		}
	}
	result = Array.from(transitiveDeps);
	transitiveDepsCache.set(symbol, result);
	return result;
}
function shouldPreprocess(fileName) {
	var content = readFile(fileName).trim();
	return content.startsWith("#preprocess\n") || content.startsWith("#preprocess\r\n");
}
function getIncludeFile(fileName, alwaysPreprocess, shortName) {
	shortName ??= fileName;
	let result = `// include: ${shortName}\n`;
	if (alwaysPreprocess || shouldPreprocess(fileName)) result += processMacros(preprocess(fileName), fileName);
	else result += readFile(fileName);
	result += `// end include: ${shortName}\n`;
	return result;
}
function getSystemIncludeFile(fileName) {
	return getIncludeFile(localFile(fileName), true, fileName);
}
function preJS() {
	let result = "";
	for (const fileName of PRE_JS_FILES) result += getIncludeFile(fileName);
	return result;
}
function isMethodDef(tokens, i) {
	if (tokens[i + 1]?.type.label !== "(") return false;
	let depth = 1;
	for (let j = i + 2; j < tokens.length; j++) {
		const label = tokens[j].type.label;
		if (label === "(") depth++;
		else if (label === ")") {
			depth--;
			if (depth === 0) return tokens[j + 1]?.type.label === "{";
		}
	}
	return false;
}
const implicitSnippetDeps = /* @__PURE__ */ new Set([
	"getDynCaller",
	"getWasmTableEntry",
	"makeBigInt",
	"runtimeKeepalivePush",
	"runtimeKeepalivePop",
	"UTF8ToString",
	"getValue",
	"setValue",
	"HEAP8",
	"HEAP16",
	"HEAPU8",
	"HEAPU16",
	"HEAP32",
	"HEAPU32",
	"HEAPF32",
	"HEAPF64",
	"HEAP64",
	"HEAPU64"
]);
function findLibrarySymbol(name, isUserSnippet = false) {
	let sym;
	if (LibraryManager.symbols.has("$" + name)) sym = "$" + name;
	else if (!isUserSnippet && name.startsWith("_") && LibraryManager.symbols.has(name.slice(1))) sym = name.slice(1);
	if (sym && sym !== "$noExitRuntime") return sym;
}
function calcImplicitDeps(snippet, isUserSnippet = false) {
	const found = /* @__PURE__ */ new Set();
	const typeofSyms = /* @__PURE__ */ new Set();
	const tokens = Array.from(tokenizer(snippet, { ecmaVersion: 2022 }));
	for (let i = 0; i < tokens.length; i++) {
		const tok = tokens[i];
		if (tok.type.label !== "name") continue;
		const name = tok.value;
		const prevToken = tokens[i - 1];
		const nextToken = tokens[i + 1];
		if (prevToken?.type.label === "." || prevToken?.type.label === "?.") continue;
		if (prevToken?.type.keyword === "function" || prevToken?.type.keyword === "class") continue;
		if (nextToken?.type.label === ":" && (prevToken?.type.label === "{" || prevToken?.type.label === ",")) continue;
		if (isMethodDef(tokens, i)) continue;
		if (prevToken?.type.keyword === "typeof") {
			if (nextToken?.type.label !== ".") typeofSyms.add(name);
			continue;
		}
		if (typeofSyms.has(name)) continue;
		if (name === "eval" && nextToken?.type.label === "(") {
			found.add("$HEAP8");
			found.add("$HEAPU8");
			found.add("$HEAP16");
			found.add("$HEAPU16");
			found.add("$HEAP32");
			found.add("$HEAPU32");
			found.add("$HEAPF32");
			found.add("$HEAPF64");
			if (WASM_BIGINT || MEMORY64) {
				found.add("$HEAP64");
				found.add("$HEAPU64");
			}
			continue;
		}
		if (isUserSnippet && !implicitSnippetDeps.has(name)) continue;
		const dep = findLibrarySymbol(name, isUserSnippet);
		if (dep) found.add(dep);
	}
	return found;
}
function checkShadowing(symbol, mangled, contentText) {
	function checkBoundName(name) {
		if (name === mangled) return;
		const shadowed = findLibrarySymbol(name);
		if (shadowed) error(`${symbol}: local binding '${name}' shadows library symbol '${shadowed}'`);
	}
	function walkPattern(node) {
		if (!node) return;
		switch (node.type) {
			case "Identifier":
				checkBoundName(node.name);
				break;
			case "AssignmentPattern":
				walkPattern(node.left);
				break;
			case "ArrayPattern":
				node.elements.forEach(walkPattern);
				break;
			case "ObjectPattern":
				node.properties.forEach((p) => walkPattern(p.value || p.argument));
				break;
			case "RestElement": walkPattern(node.argument);
		}
	}
	function walk(node) {
		switch (node.type) {
			case "VariableDeclarator":
				walkPattern(node.id);
				break;
			case "FunctionDeclaration":
			case "FunctionExpression":
			case "ArrowFunctionExpression":
				if (node.id) checkBoundName(node.id.name);
				node.params.forEach(walkPattern);
				break;
			case "ClassDeclaration":
			case "ClassExpression":
				if (node.id) checkBoundName(node.id.name);
				break;
			case "CatchClause": walkPattern(node.param);
		}
		for (const child of Object.values(node)) if (typeof child?.type === "string") walk(child);
		else if (Array.isArray(child)) {
			for (const elem of child) if (typeof elem?.type === "string") walk(elem);
		}
	}
	walk(parse(contentText, { ecmaVersion: 2022 }));
}
function sigToArgs(sig) {
	const args = [];
	for (var i = 1; i < sig.length; i++) args.push(`a${i}`);
	return args.join(",");
}
function handleI64Signatures(sym, snippet) {
	return modifyJSFunction(snippet, (args, body, async_, oneliner) => {
		let argLines = args.split("\n");
		argLines = argLines.map((line) => line.split("//")[0]);
		const argNames = argLines.join(" ").split(",").map((name) => name.trim());
		const newArgs = [];
		let argConversions = "";
		if (sym.sig.length > argNames.length + 1) {
			error(`handleI64Signatures: signature '${sym.sig}' too long for ${sym.name}(${argNames.join(", ")})`);
			return snippet;
		}
		for (const [i, name] of argNames.entries()) {
			const argType = sym.sig[i + 1];
			if (WASM_BIGINT && (MEMORY64 && argType == "p" || sym.i53abi && argType == "j")) argConversions += `  ${receiveI64ParamAsI53(name, void 0, false)}\n`;
			else if (argType == "j" && sym.i53abi) {
				argConversions += `  ${receiveI64ParamAsI53(name, void 0, false)}\n`;
				newArgs.push(defineI64Param(name));
			} else if (argType == "p" && CAN_ADDRESS_2GB) {
				argConversions += `  ${name} >>>= 0;\n`;
				newArgs.push(name);
			} else newArgs.push(name);
		}
		if (!WASM_BIGINT) args = newArgs.join(",");
		if (sym.sig[0] == "j" && sym.i53abi || sym.sig[0] == "p" && MEMORY64) {
			const isAsync = sym.isAsync();
			const await_ = isAsync ? "await " : "";
			const orig_async_ = async_;
			async_ = isAsync ? "async " : async_;
			const maybePromise = !isAsync && sym.isAutoBody();
			const convert = (v) => maybePromise ? `(${v} instanceof Promise ? ${v}.then((v) => ${makeReturn64("v")}) : ${makeReturn64(v)})` : makeReturn64(await_ + v);
			if (oneliner) {
				if (body.startsWith("abort(")) return snippet;
				if (argConversions || maybePromise) return `${async_}(${args}) => {
${argConversions}
var ret = ${body};
return ${convert("ret")};
}`;
				return `${async_}(${args}) => ${makeReturn64(await_ + body)};`;
			}
			return `\
${async_}function(${args}) {
${argConversions}
var ret = (${orig_async_}() => { ${body} })();
return ${convert("ret")};
}`;
		}
		if (oneliner) body = `return ${body}`;
		return `\
${async_}function(${args}) {
${argConversions}
${body};
}`;
	});
}
function handleSyncArg(sym, snippet) {
	const sync = sym.isAsync() || sym.asyncVariantOf ? "false" : PTHREADS && sym.proxy == "sync" ? "!PThread.currentProxiedOperationCallerThread" : "true";
	return modifyJSFunction(snippet, (args, body, async_, oneliner) => {
		const params = args.split(",").map((a) => a.trim()).filter((a) => a);
		if (params.at(-1) != "sync") return snippet;
		if (sym.sig && params.length != sym.sig.length) {
			error(`JS library error: '${sym.name}' must take 'sync' as parameter ${sym.sig.length}, after the ${sym.sig.length - 1} of its '__sig'`);
			return snippet;
		}
		if (!oneliner) body = `{\n${body}\n}`;
		const outer = params.slice(0, -1).join(", ");
		return `\
function(${outer}) {
  return (${async_}(${args}) => ${body})(${outer}${outer ? ", " : ""}${sync});
}\n`;
	});
}
function handleAsyncFunction(sym, snippet) {
	const return64 = sym.sig && (MEMORY64 && sym.sig.startsWith("p") || sym.sig.startsWith("j"));
	let handleAsync = "Asyncify.handleAsync(innerFunc)";
	if (return64 && ASYNCIFY == 1) handleAsync = makeReturn64(handleAsync);
	let proxiedDispatch = "";
	if (ASYNCIFY == 1 && PTHREADS && sym.proxy == "sync") proxiedDispatch = "if (PThread.currentProxiedOperationCallerThread) return innerFunc();\n  ";
	return modifyJSFunction(snippet, (args, body, async_, oneliner) => {
		if (!oneliner) body = `{\n${body}\n}`;
		return `\
function(${args}) {
  let innerFunc = ${async_} () => ${body};
  ${proxiedDispatch}return ${handleAsync};
}\n`;
	});
}
const PROXY_ASYNC = 0;
const PROXY_SYNC = 1;
const PROXY_SYNC_ASYNC = 2;
function createUndefinedStub(symbol, dependent) {
	const mangled = mangleCSymbolName(symbol);
	const isWeakImport = WEAK_IMPORTS.has(symbol);
	if (!isDefined(symbol) && !isWeakImport) {
		if (PROXY_TO_PTHREAD && !MAIN_MODULE && symbol == "__main_argc_argv") {
			error("PROXY_TO_PTHREAD proxies main() for you, but no main exists");
			return;
		}
		let undefinedSym = symbol;
		if (symbol === "__main_argc_argv") undefinedSym = "main/__main_argc_argv";
		let msg = "undefined symbol: " + undefinedSym;
		if (dependent) msg += ` (referenced by ${dependent})`;
		if (ERROR_ON_UNDEFINED_SYMBOLS) {
			error(msg);
			warnOnce("To disable errors for undefined symbols use `-sERROR_ON_UNDEFINED_SYMBOLS=0`");
			warnOnce(`${mangled} may need to be added to EXPORTED_FUNCTIONS if it arrives from a system library`);
		} else if (WARN_ON_UNDEFINED_SYMBOLS) warn(msg);
		else debugLog(msg);
		if (symbol === "__main_argc_argv" && STANDALONE_WASM) warn("To build in STANDALONE_WASM mode without a main(), use emcc --no-entry");
	}
	let stubFunctionBody = `abort('missing function: ${symbol}');`;
	if (MAIN_MODULE) {
		let target = `wasmImports['${symbol}']`;
		if (ASYNCIFY) target = `asyncifyStubs['${symbol}']`;
		let assertion = "";
		if (ASSERTIONS) assertion += `if (!${target} || ${target}.stub) abort("external symbol '${symbol}' is missing. perhaps a side module was not linked in? if this function was expected to arrive from a system library, try to build the MAIN_MODULE with EMCC_FORCE_STDLIBS=1 in the environment");\n`;
		stubFunctionBody = assertion + `return ${target}(...args);`;
	}
	librarySymbols.push(mangled);
	let stubText = `function ${mangled}(...args) {\n${stubFunctionBody}\n}\n${mangled}.stub = true;`;
	if (ASYNCIFY && MAIN_MODULE) stubText += `\nasyncifyStubs['${symbol}'] = undefined;`;
	return stubText;
}
async function runJSify(outputFile, symbolsOnly) {
	const libraryItems = [];
	const libraryAliases = [];
	const asyncFuncs = [];
	const postSets = [];
	LibraryManager.load();
	let outputHandle = process.stdout;
	if (outputFile) outputHandle = await fs.open(outputFile, "w");
	async function writeOutput(str) {
		if (EXPORT_ES6) str = str.replaceAll("EMSCRIPTEN$IMPORT$META", "import.meta");
		await outputHandle.write(str + "\n");
	}
	const symbolsNeeded = DEFAULT_LIBRARY_FUNCS_TO_INCLUDE;
	symbolsNeeded.push(...extraLibraryFuncs);
	if (!symbolsOnly) {
		for (const fileName of [...PRE_JS_FILES, ...POST_JS_FILES]) {
			const content = getIncludeFile(fileName);
			if (!errorOccured()) symbolsNeeded.push(...calcImplicitDeps(content, true));
		}
		for (const snippet of EM_JS_SNIPPETS) symbolsNeeded.push(...calcImplicitDeps(snippet, true));
	}
	for (const sym of EXPORTED_RUNTIME_METHODS) if (LibraryManager.symbols.has("$" + sym)) symbolsNeeded.push("$" + sym);
	for (const sym of LibraryManager.symbols.values()) if (!sym.const && !(INCLUDE_FULL_LIBRARY && !symbolsOnly && sym.asyncVariantOf)) {
		if (INCLUDE_FULL_LIBRARY || EXPORTED_FUNCTIONS.has(mangleCSymbolName(sym.name))) symbolsNeeded.push(sym.name);
	}
	function processLibraryFunction(snippet, sym, mangled) {
		snippet = snippet.toString().replace(/\r\n/gm, "\n");
		if (snippet.startsWith(sym.name)) snippet = "function " + snippet;
		if (LIBRARY_DEBUG && !sym.isJsOnly()) snippet = modifyJSFunction(snippet, (args, body, _async, oneliner) => {
			var run_func;
			if (oneliner) run_func = `var ret = ${body}`;
			else run_func = `var ret = (() => { ${body} })();`;
			return `\
function(${args}) {
  dbg("[library call:${mangled}: " + Array.from(arguments, prettyPrint) + "]");
  ${run_func}
  dbg("  [     return:" + prettyPrint(ret));
  return ret;
}`;
		});
		const needsI64Handling = sym.sig && (sym.i53abi && sym.sig.includes("j") || (MEMORY64 || CAN_ADDRESS_2GB) && sym.sig.includes("p"));
		if (sym.i53abi) {
			if (!sym.sig) error(`JS library error: '__i53abi' decorator requires '__sig' decorator: '${sym.name}'`);
			if (!sym.sig.includes("j")) error(`JS library error: '__i53abi' only makes sense when '__sig' includes 'j' (int64): '${sym.name}'`);
		}
		if (needsI64Handling && !sym.asyncVariantOf) snippet = handleI64Signatures(sym, snippet);
		if (sym.isAutoBody()) snippet = handleSyncArg(sym, snippet);
		if (sym.isAsync() && sym.async == "auto") snippet = handleAsyncFunction(sym, snippet);
		if (sym.proxy) {
			if (![
				"sync",
				"async",
				"none"
			].includes(sym.proxy)) error(`JS library error: invalid proxying mode '${sym.name}__proxy: ${sym.proxy}' specified`);
			if (SHARED_MEMORY && sym.proxy != "none") {
				if (PTHREADS) snippet = modifyJSFunction(snippet, (args, body, async_, oneliner) => {
					if (oneliner) body = `return ${body}`;
					let proxyMode = PROXY_ASYNC;
					if (sym.proxy === "sync") {
						if (sym.async || sym.isAutoBody()) proxyMode = PROXY_SYNC_ASYNC;
						else proxyMode = PROXY_SYNC;
					}
					const rtnType = sym.sig?.[0];
					let proxyFunc = MEMORY64 && rtnType == "p" ? "proxyToMainThreadPtr" : "proxyToMainThread";
					let modeArg = `, ${proxyMode}`;
					if (sym.asyncVariantKind == "promise") {
						proxyFunc = "proxyToMainThreadPromise";
						modeArg = "";
					}
					return `
${async_}function(${args}) {
if (ENVIRONMENT_IS_PTHREAD)
  return ${proxyFunc}(${proxiedFunctionTable.length}, 0${modeArg}${args ? ", " : ""}${args});
${body}
}\n`;
				});
				else if (WASM_WORKERS && ASSERTIONS) snippet = modifyJSFunction(snippet, (args, body) => `
function(${args}) {
  assert(!ENVIRONMENT_IS_WASM_WORKER, "attempt to call proxied function '${mangled}' from a Wasm Worker (where proxying is not possible)");
  ${body}
}\n`);
				proxiedFunctionTable.push(mangled);
			}
		}
		if (sym.asyncVariantKind == "promise") snippet = modifyJSFunction(snippet, (args, body, async_, oneliner) => {
			if (!oneliner) body = `(${async_}() => {\n${body}\n})()`;
			const proxied = PTHREADS && sym.proxy == "sync";
			return `\
function(${args}) {
  var r = ${body};
  ${proxied ? "if (ENVIRONMENT_IS_PTHREAD) return r;" : ""}
  r = Promise.resolve(r).then((v) => v ?? 0);
  ${proxied ? "if (PThread.currentProxiedOperationCallerThread) return r;" : ""}
  return addPromise(r.catch(() => { throw 0; }));
}\n`;
		});
		if (needsI64Handling && sym.asyncVariantOf) snippet = handleI64Signatures(sym, snippet);
		return snippet;
	}
	function symbolHandler(symbol) {
		if (LINK_AS_CXX && !WASM_EXCEPTIONS && DISABLE_EXCEPTION_THROWING && symbol.startsWith("__cxa_find_matching_catch_")) {
			error("DISABLE_EXCEPTION_THROWING was set (likely due to -fno-exceptions), which means no C++ exception throwing support code is linked in, but exception catching code appears. Either do not set DISABLE_EXCEPTION_THROWING (if you do want exception throwing) or compile all source files with -fno-exceptions (so that no exceptions support code is required); also make sure DISABLE_EXCEPTION_CATCHING is set to the right value - if you want exceptions, it should be off, and vice versa.");
			return;
		}
		function addFromLibrary(symbol, dependent) {
			if (isDecorator(symbol)) return;
			if (WASM_EXPORTS.has(symbol)) return;
			if (symbol in addedLibraryItems) return;
			addedLibraryItems[symbol] = true;
			const sym = LibraryManager.symbols.get(symbol);
			if (!sym) {
				if (symbolsOnly) return;
				return createUndefinedStub(symbol, dependent);
			}
			const explicitDeps = new Set(sym.deps);
			if (!WASM_BIGINT && sym.sig?.[0] == "j") sym.deps.push("setTempRet0");
			if (sym.isAsync()) asyncFuncs.push(symbol);
			function addImplicitDeps(snippet) {
				for (const dep of calcImplicitDeps(snippet)) {
					if (dep === symbol) continue;
					if (explicitDeps.has(dep)) {
						if (!symbolsOnly && (STRICT || !sym.user) && sym.value !== dep) {
							warn(`${symbol}: redundant __deps entry: ${dep}`);
							explicitDeps.delete(dep);
						}
					} else if (!sym.deps.includes(dep)) {
						if (!symbolsOnly) debugLog(`auto-detected dependency: ${symbol} -> ${dep}`);
						sym.deps.push(dep);
					}
				}
			}
			if (symbolsOnly) {
				let snippet = sym.value;
				if (!sym.isAlias()) {
					if (typeof snippet === "object") snippet = stringifyWithFunctions(snippet);
					else if (typeof snippet === "function") snippet = snippet.toString();
					else if (typeof snippet === "string") {
						if (sym.const && !snippet.startsWith("=")) snippet = null;
						else snippet = snippet.replace(/^[=;]/, "");
					}
					if (typeof snippet === "string") addImplicitDeps(snippet);
				}
				if (typeof sym.postset === "string") addImplicitDeps(sym.postset);
				return;
			}
			const mangled = mangleCSymbolName(symbol);
			let snippet = sym.value;
			if (!sym.const) librarySymbols.push(mangled);
			if (sym.export) extraExports.add(mangled);
			let isFunction = typeof snippet === "function";
			let isNativeAlias = false;
			if (sym.postset) {
				const postsetString = typeof sym.postset === "function" ? sym.postset() : sym.postset;
				if (postsetString) {
					postSets.push(postsetString + ";");
					if (typeof sym.postset === "string") addImplicitDeps(postsetString);
				}
			}
			let aliasTarget;
			if (sym.isAlias()) {
				aliasTarget = snippet;
				if (WASM_EXPORTS.has(aliasTarget)) {
					debugLog(`native alias: ${mangled} -> ${aliasTarget}`);
					nativeAliases[mangled] = aliasTarget;
					snippet = void 0;
					isNativeAlias = true;
				} else {
					debugLog(`js alias: ${mangled} -> ${aliasTarget}`);
					snippet = mangleCSymbolName(aliasTarget);
					const isSigRelevant = MAIN_MODULE || MEMORY64 || CAN_ADDRESS_2GB || sym.sig?.includes("j");
					const targetSig = LibraryManager.symbols.get(aliasTarget)?.sig;
					if (isSigRelevant && sym.sig && targetSig && sym.sig != targetSig) {
						debugLog(`${symbol}: Alias target (${aliasTarget}) has different signature (${sym.sig} vs ${targetSig})`);
						isFunction = true;
						snippet = `(${sigToArgs(sym.sig)}) => ${snippet}(${sigToArgs(targetSig)})`;
					}
				}
			} else if (typeof snippet === "object") {
				if (sym.const) error(`JS library error: '__const' decorator cannot be used with objects: '${symbol}'`);
				snippet = stringifyWithFunctions(snippet);
				addImplicitDeps(snippet);
			} else if (typeof snippet === "string") {
				if (!sym.const && (arrowFuncRe.test(snippet) || regularFuncRe.test(snippet))) isFunction = true;
				else if (!sym.const || snippet.startsWith("=")) addImplicitDeps(snippet.replace(/^[=;]/, ""));
			}
			if (isFunction) {
				snippet = processLibraryFunction(snippet, sym, mangled);
				addImplicitDeps(snippet);
			}
			if (sym.user) for (const dep of sym.deps) {
				const depSym = LibraryManager.symbols.get(dep);
				if (depSym?.internal && !depSym.user) warn(`user library symbol '${symbol}' depends on internal symbol '${dep}'`);
			}
			debugLog(`adding ${symbol} (referenced by ${dependent})`);
			function addDependency(dep) {
				if (typeof dep === "function") return dep();
				if (dep === "$noExitRuntime") error("noExitRuntime cannot be referenced via __deps mechanism.  Use DEFAULT_LIBRARY_FUNCS_TO_INCLUDE or EXPORTED_RUNTIME_METHODS");
				return addFromLibrary(dep, `${symbol}, referenced by ${dependent}`);
			}
			let contentText;
			if (isFunction) {
				if (sym.const) error(`JS library error: '__const' decorator cannot be used with functions: '${symbol}'`);
				if ((USE_ASAN || USE_LSAN) && sym.noleakcheck) {
					contentText = modifyJSFunction(snippet, (args, body) => `(${args}) => noLeakCheck(() => {${body}})`);
					sym.deps.push("$noLeakCheck");
				} else contentText = snippet;
				if (arrowFuncRe.test(contentText)) contentText = `var ${mangled} = ` + contentText + ";";
				else if (contentText.startsWith("class ")) contentText = contentText.replace(/^class(?:\s+(?!extends\b)[^{\s]+)?/, `class ${mangled}`);
				else {
					assert(regularFuncRe.test(contentText), `unexpected function form for '${symbol}'`);
					contentText = contentText.replace(regularFuncRe, `$1function ${mangled}(`);
				}
			} else if (typeof snippet === "string" && snippet.startsWith(";")) {
				if (sym.const) error(`JS library error: '__const' decorator cannot be used with ';'-prefixed snippets: '${symbol}'`);
				contentText = "var " + mangled + snippet;
				if (snippet.at(-1) != ";" && snippet.at(-1) != "}") contentText += ";";
			} else if (typeof snippet === "undefined") {
				if (sym.const) error(`JS library error: '__const' decorator cannot be used with undefined symbols: '${symbol}'`);
				if (isNativeAlias) contentText = "";
				else contentText = `var ${mangled};`;
			} else {
				if (typeof snippet === "string") {
					if (snippet[0] == "=") snippet = snippet.slice(1);
					else if (sym.const) snippet = JSON.stringify(snippet);
				} else if (typeof snippet === "bigint") snippet = `${snippet}n`;
				contentText = `${sym.const ? "const" : "var"} ${mangled} = ${snippet};`;
			}
			if (CHECK_DEPS && (STRICT || !sym.user) && contentText) checkShadowing(symbol, mangled, contentText);
			if (contentText && MODULARIZE == "instance" && shouldExportLibrarySymbol(mangled) && !sym.const) contentText = "export " + contentText;
			if (sym.sig && MAIN_MODULE && !isNativeAlias) {
				let sig = sym.sig;
				if (!WASM_BIGINT) sig = sig[0].replace("j", "i") + sig.slice(1).replace(/j/g, "ii");
				contentText += `\n${mangled}.sig = '${sig}';`;
			}
			if (sym.isAsync()) {
				assert(isFunction);
				contentText += `\n${mangled}.isAsync = true;`;
			}
			const commentText = contentText && sym.docs ? sym.docs : "";
			if (EMIT_TSD) LibraryManager.libraryDefinitions[mangled] = {
				docs: sym.docs ?? null,
				snippet: snippet ?? null
			};
			const joinChunks = (chunks) => chunks.filter(Boolean).join("\n");
			const stringDeps = sym.deps.filter((d) => typeof d !== "function").sort();
			const funcDeps = sym.deps.filter((d) => typeof d === "function");
			const depsText = joinChunks([...stringDeps, ...funcDeps].map(addDependency));
			if (aliasTarget && !isNativeAlias && !isFunction) {
				libraryAliases.push(joinChunks([commentText, contentText]));
				return depsText;
			}
			return joinChunks([
				depsText,
				commentText,
				contentText
			]);
		}
		const JS = addFromLibrary(symbol, "root reference (e.g. compiled C/C++ code)");
		libraryItems.push(JS);
	}
	function includeSystemFile(fileName) {
		writeOutput(getSystemIncludeFile(fileName));
	}
	function includeFile(fileName) {
		writeOutput(getIncludeFile(fileName));
	}
	function finalCombiner() {
		includeSystemFile(MINIMAL_RUNTIME ? "shell_minimal.js" : "shell.js");
		includeSystemFile(MINIMAL_RUNTIME ? "preamble_minimal.js" : "preamble.js");
		writeOutput("// Begin JS library code\n");
		for (const item of [
			...libraryItems,
			...libraryAliases,
			...postSets
		]) writeOutput(indentify(item ?? "", 2));
		writeOutput("// End JS library code\n");
		if (!MINIMAL_RUNTIME) includeSystemFile("postlibrary.js");
		if (PTHREADS) writeOutput(`
// proxiedFunctionTable specifies the list of functions that can be called
// either synchronously or asynchronously from other threads in postMessage()d
// or internally queued events. This way a pthread in a Worker can synchronously
// access e.g. the DOM on the main thread.
var proxiedFunctionTable = [
  ${proxiedFunctionTable.join(",\n  ")}
];
`);
		writeOutput("// EMSCRIPTEN_END_FUNCS\n");
		includeSystemFile(MINIMAL_RUNTIME ? "postamble_minimal.js" : "postamble.js");
		for (const fileName of POST_JS_FILES) includeFile(fileName);
		if (MODULARIZE && MODULARIZE != "instance") includeSystemFile("postamble_modularize.js");
		if (errorOccured()) throw Error("Aborting compilation due to previous errors");
		writeOutput("//FORWARDED_DATA:" + JSON.stringify({
			librarySymbols,
			extraExports: Array.from(extraExports),
			nativeAliases,
			warnings: warningOccured(),
			asyncFuncs,
			libraryDefinitions: LibraryManager.libraryDefinitions,
			ATPRERUNS: ATPRERUNS.join("\n"),
			ATMODULES: ATMODULES.join("\n"),
			ATINITS: ATINITS.join("\n"),
			ATPOSTCTORS: ATPOSTCTORS.join("\n"),
			ATMAINS: ATMAINS.join("\n"),
			ATPOSTRUNS: ATPOSTRUNS.join("\n"),
			ATEXITS: ATEXITS.join("\n")
		}));
	}
	timer.start("symbolHandler");
	for (const sym of symbolsNeeded) symbolHandler(sym);
	timer.stop("symbolHandler");
	if (symbolsOnly) {
		const symbolDeps = {};
		for (const sym of LibraryManager.symbols.values()) if (!sym.const) {
			const transitiveDeps = getTransitiveDeps(sym.name);
			symbolDeps[sym.name] = transitiveDeps.filter((d) => !isJsOnlySymbol(d) && !LibraryManager.symbols.has(d));
		}
		writeOutput(JSON.stringify({
			deps: symbolDeps,
			asyncFuncs,
			extraLibraryFuncs
		}));
	} else {
		timer.start("finalCombiner");
		finalCombiner();
		timer.stop("finalCombiner");
	}
	if (errorOccured()) throw Error("Aborting compilation due to previous errors");
	if (outputFile) await outputHandle.close();
}
addToCompileTimeContext({
	extraLibraryFuncs,
	addedLibraryItems,
	preJS
});
// tools/compiler.mjs
/**
* @license
* Copyright 2010 The Emscripten Authors
* SPDX-License-Identifier: MIT
*/
timer.start("startup");
loadDefaultSettings();
const { values, positionals } = parseArgs({
	options: {
		help: {
			type: "boolean",
			short: "h"
		},
		"symbols-only": { type: "boolean" },
		output: {
			type: "string",
			short: "o"
		}
	},
	allowPositionals: true
});
if (values.help) {
	console.log(`\
Main entry point for JS compiler

If no -o file is specified then the generated code is written to stdout.

Usage: compiler.mjs <settings.json> [-o out.js] [--symbols-only]`);
	process.exit(0);
}
timer.start("read settings");
let settingsFile = positionals[0];
assert(settingsFile, "settings file not specified");
if (settingsFile == "-") settingsFile = 0;
const userSettings = JSON.parse(readFile(settingsFile));
applySettings(userSettings);
timer.stop("read settings");
const symbolsOnly = values["symbols-only"];
process.env["EMCC_BUILD_DIR"] = process.cwd();
if (!ALL_INCOMING_MODULE_JS_API.size) ALL_INCOMING_MODULE_JS_API = /* @__PURE__ */ new Set([...INCOMING_MODULE_JS_API, ...EXTRA_INCOMING_JS_API]);
if (symbolsOnly) INCLUDE_FULL_LIBRARY = 1;
assert(!SIDE_MODULE || ASYNCIFY && symbolsOnly, "JS compiler should only run on side modules if asyncify is used.");
timer.stop("startup");
try {
	timer.start("runJSify");
	await runJSify(values.output, symbolsOnly);
	timer.stop("runJSify");
} catch (err) {
	if (err.toString().includes("Aborting compilation due to previous errors")) printErr(err);
	else {
		printErr("Internal compiler error JS compiler");
		printErr("Please create a bug report at https://github.com/emscripten-core/emscripten/issues/");
		printErr("with a log of the build and the input files used to run. Exception message: \"" + (err.stack || err));
	}
	process.stdout.once("drain", () => process.exit(1));
	console.log(" ");
	setTimeout(() => process.exit(1), 500);
}
export { symbolsOnly };
