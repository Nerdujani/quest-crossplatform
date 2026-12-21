import assert from "node:assert";
import * as url from "node:url";
import * as path from "node:path";
import * as fs from "node:fs";
import { existsSync } from "node:fs";
import * as vm from "node:vm";
import * as os from "node:os";
// src/utility.mjs
/**
* @license
* Copyright 2010 The Emscripten Authors
* SPDX-License-Identifier: MIT
*/
let warnings = false;
function warningOccured() {
	return warnings;
}
let currentFile = [];
function pushCurrentFile(f) {
	currentFile.push(f);
}
function popCurrentFile() {
	currentFile.pop();
}
function errorPrefix(lineNo) {
	if (!currentFile.length) return "";
	const filename = currentFile.at(-1);
	if (lineNo) return `${filename}:${lineNo}: `;
	else return `${filename}: `;
}
function warn(msg, lineNo) {
	warnings = true;
	printErr(`warning: ${errorPrefix(lineNo)}${msg}`);
}
const seenWarnings = /* @__PURE__ */ new Set();
function warnOnce(msg) {
	if (!seenWarnings.has(msg)) {
		seenWarnings.add(msg);
		warn(msg);
	}
}
let abortExecution = false;
function errorOccured() {
	return abortExecution;
}
function error(msg, lineNo) {
	abortExecution = true;
	process.exitCode = 1;
	printErr(`error: ${errorPrefix(lineNo)}${msg}`);
}
function range(size) {
	return Array.from(Array(size).keys());
}
const extraLibraryFuncs = [];
function mergeInto(obj, other, options = null) {
	if (options) {
		if (options.noOverride) {
			for (const key of Object.keys(other)) if (Object.hasOwn(obj, key)) {
				error(`Symbol re-definition in JavaScript library: ${key}. Do not use noOverride if this is intended`);
				return;
			}
		}
		if (options.checkSig) {
			for (const [key, value] of Object.entries(other)) if (typeof value === "function" && !Object.hasOwn(other, key + "__sig")) {
				error(`__sig is missing for function: ${key}. Do not use checkSig if this is intended`);
				return;
			}
		}
	}
	if (!options || !options.allowMissing) for (const ident of Object.keys(other)) {
		const parts = splitDecorator(ident);
		if (parts) {
			const [basename] = parts;
			if (!(basename in obj) && !(basename in other)) error(`Missing library element '${basename}' for library config '${ident}'`);
		}
	}
	for (const key of Object.keys(other)) {
		const parts = splitDecorator(key);
		if (parts) {
			const [decorated, decoratorName] = parts;
			if (decoratorName === "__sig") {
				if (Object.hasOwn(obj, key)) {
					const oldsig = obj[key];
					const newsig = other[key];
					if (oldsig == newsig) warn(`signature redefinition for: ${key}`);
					else error(`signature redefinition for: ${key}. (old=${oldsig} vs new=${newsig})`);
				}
			}
			const type = typeof other[key];
			if (decoratorName == "__async") {
				if (isJsOnlySymbol(decorated)) error(`__async decorator applied to JS symbol: ${decorated}`);
			}
			if (decoratorName === "__deps") {
				const deps = other[key];
				if (!Array.isArray(deps)) error(`JS library directive ${key}=${deps} is of type '${type}', but it should be an array`);
				for (const dep of deps) if (dep && typeof dep !== "string" && typeof dep !== "function") error(`__deps entries must be of type 'string' or 'function' not '${typeof dep}': ${key}`);
			} else {
				const expected = {
					__sig: "string",
					__proxy: "string",
					__asm: "boolean",
					__postset: ["string", "function"],
					__docs: "string",
					__nothrow: "boolean",
					__noleakcheck: "boolean",
					__internal: "boolean",
					__user: "boolean",
					__async: [
						"string",
						"boolean",
						"object"
					],
					__i53abi: "boolean",
					__export: "boolean",
					__force: "boolean",
					__const: "boolean"
				}[decoratorName];
				if (type !== expected && !expected.includes(type)) error(`Decorator (${key}) has wrong type. Expected '${expected}' not '${type}'`);
			}
			if (decoratorName === "__force" && other[key]) extraLibraryFuncs.push(decorated);
		}
	}
	return Object.assign(obj, other);
}
function isJsOnlySymbol(symbol) {
	return symbol[0] == "$";
}
const decoratorSuffixes = [
	"__sig",
	"__proxy",
	"__asm",
	"__deps",
	"__postset",
	"__docs",
	"__nothrow",
	"__noleakcheck",
	"__internal",
	"__user",
	"__async",
	"__i53abi",
	"__export",
	"__force",
	"__const"
];
const decoratorSuffixSet = new Set(decoratorSuffixes);
function isDecorator(ident) {
	const index = ident.lastIndexOf("__");
	return index > 0 && decoratorSuffixSet.has(ident.slice(index));
}
/**
* If `ident` is a decorated library key (e.g. `foo__sig`), returns
* `[base, suffix]` (e.g. `['foo', '__sig']`), otherwise `null`.
*/
function splitDecorator(ident) {
	const index = ident.lastIndexOf("__");
	if (index > 0) {
		const suffix = ident.slice(index);
		if (decoratorSuffixSet.has(suffix)) return [ident.slice(0, index), suffix];
	}
	return null;
}
function defineConsts(consts) {
	const rtn = {};
	for (const [key, value] of Object.entries(consts)) {
		assert(isJsOnlySymbol(key), `expected JS-only symbol (starting with '$'): ${key}`);
		rtn[key] = value;
		rtn[key + "__const"] = true;
	}
	return rtn;
}
function defineInternalConsts(consts) {
	const rtn = defineConsts(consts);
	for (const key of Object.keys(consts)) rtn[key + "__internal"] = true;
	return rtn;
}
function readFile(filename) {
	return fs.readFileSync(filename, "utf8");
}
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const srcDir = path.basename(__dirname) === "src" ? __dirname : path.join(__dirname, "../src");
function localFile(filename) {
	assert(!path.isAbsolute(filename));
	return path.join(srcDir, filename);
}
function read(filename) {
	if (!path.isAbsolute(filename)) filename = localFile(filename);
	return readFile(filename);
}
function printErr(...args) {
	console.error(...args);
}
function debugLog(...args) {
	if (VERBOSE) printErr(...args);
}
var Profiler = class {
	ids = [];
	constructor() {
		this.start("overall");
	}
	log(msg) {
		const depth = this.ids.length;
		printErr("[prof] " + " ".repeat(depth) + msg);
	}
	start(id) {
		this.log(`-> ${id}`);
		const now = performance.now();
		this.ids.push([id, now]);
	}
	stop(id) {
		const [poppedId, startTime] = this.ids.pop();
		assert(id === poppedId);
		const duration = performance.now() - startTime;
		this.log(`<- ${id} [${duration.toFixed(1)} ms]`);
	}
	terminate() {
		while (this.ids.length) {
			const lastID = this.ids.at(-1)[0];
			this.stop(lastID);
		}
	}
};
var NullProfiler = class {
	start(_id) {}
	stop(_id) {}
	terminate() {}
};
const EMPROFILE = process.env.EMPROFILE == "2";
const timer = EMPROFILE ? new Profiler() : new NullProfiler();
if (EMPROFILE) process.on("exit", () => timer.terminate());
/**
* Context in which JS library code is evaluated.  This is distinct from the
* global scope of the compiler itself which avoids exposing all of the compiler
* internals to user JS library code.
*/
const compileTimeContext = vm.createContext({
	process,
	console
});
/**
* A symbols to the macro context.
* This will makes the symbols available to JS library code at build time.
*/
function addToCompileTimeContext(object) {
	Object.assign(compileTimeContext, object);
}
const setLikeSettings = [
	"EXPORTED_FUNCTIONS",
	"WASM_EXPORTS",
	"SIDE_MODULE_EXPORTS",
	"INCOMING_MODULE_JS_API",
	"ALL_INCOMING_MODULE_JS_API",
	"EXTRA_INCOMING_JS_API",
	"EXPORTED_RUNTIME_METHODS",
	"WEAK_IMPORTS"
];
const settingsCallbacks = [];
let settingsLoaded = false;
function onSettingsLoaded(cb) {
	assert(!settingsLoaded);
	settingsCallbacks.push(cb);
}
function setSettings(obj) {
	for (const key of setLikeSettings) if (typeof obj[key] !== "undefined") obj[key] = new Set(obj[key]);
	Object.assign(globalThis, obj);
	addToCompileTimeContext(obj);
}
function applySettings(obj) {
	assert(!settingsLoaded);
	settingsLoaded = true;
	setSettings(obj);
	for (const cb of settingsCallbacks) cb();
}
function loadSettingsFile(f) {
	timer.start("loadSettingsFile");
	const settings = {};
	vm.runInNewContext(readFile(f), settings, { filename: f });
	setSettings(settings);
	timer.stop("loadSettingsFile");
	return settings;
}
function loadDefaultSettings() {
	const rtn = loadSettingsFile(localFile("settings.js"));
	Object.assign(rtn, loadSettingsFile(localFile("settings_internal.js")));
	return rtn;
}
function runInMacroContext(code, options) {
	compileTimeContext["__filename"] = options.filename;
	compileTimeContext["__dirname"] = path.dirname(options.filename);
	return vm.runInContext(code, compileTimeContext, options);
}
addToCompileTimeContext({
	assert,
	decoratorSuffixes,
	defineConsts,
	defineInternalConsts,
	error,
	isDecorator,
	isJsOnlySymbol,
	mergeInto,
	read,
	warn,
	warnOnce,
	printErr,
	range
});
// src/parseTools.mjs
/**
* @license
* Copyright 2010 The Emscripten Authors
* SPDX-License-Identifier: MIT
*
* Helpers and tools for use at compile time by JavaScript library files.
*
* Tests live in test/other/test_parseTools.js.
*/
const FOUR_GB = 4294967296;
const WASM_PAGE_SIZE = 65536;
const FLOAT_TYPES = /* @__PURE__ */ new Set(["float", "double"]);
const TARGET_NOT_SUPPORTED = 2147483647;
function mangleUnsupportedSyntax(text) {
	if (EXPORT_ES6) text = text.replaceAll("import.meta", "EMSCRIPTEN$IMPORT$META");
	if (MODULARIZE && USE_CLOSURE_COMPILER) {
		if (EXPORT_ES6) text = text.replaceAll("await import", "EMSCRIPTEN$AWAIT||import");
		text = text.replaceAll("await createWasm()", "EMSCRIPTEN$AWAIT(createWasm())");
		text = text.replaceAll("await run()", "EMSCRIPTEN$AWAIT(run())");
		text = text.replaceAll("await instantiatePromise", "EMSCRIPTEN$AWAIT(instantiatePromise)");
		text = text.replaceAll("await init()", "EMSCRIPTEN$AWAIT(init())");
	}
	return text;
}
function processMacros(text, filename) {
	pushCurrentFile(filename);
	try {
		text = text.replace(/{{{([\s\S]+?)}}}/g, (_, str) => {
			return runInMacroContext(str, { filename })?.toString() ?? "";
		});
		return mangleUnsupportedSyntax(text);
	} finally {
		popCurrentFile();
	}
}
function findIncludeFile(filename, currentDir) {
	if (path.isAbsolute(filename)) return existsSync(filename) ? filename : null;
	const includePath = [currentDir, srcDir];
	for (const p of includePath) {
		const f = path.join(p, filename);
		if (existsSync(f)) return f;
	}
	return null;
}
function preprocess(filename) {
	let text = readFile(filename);
	text = text.replace(/\r\n/g, "\n");
	const IGNORE = 0;
	const SHOW = 1;
	const IGNORE_ALL = 2;
	const showStack = [];
	const showCurrentLine = () => showStack.every((x) => x == SHOW);
	const fileExt = filename.split(".").pop().toLowerCase();
	const isHtml = fileExt === "html" || fileExt === "htm" ? true : false;
	let inStyle = false;
	const lines = text.split("\n");
	if (!lines.at(-1)) lines.pop();
	let ret = "";
	let emptyLine = false;
	pushCurrentFile(filename);
	try {
		for (const [i, line] of lines.entries()) {
			if (isHtml) {
				if (line.includes("<style") && !inStyle) inStyle = true;
				if (line.includes("</style") && inStyle) inStyle = false;
				if (inStyle) {
					if (showCurrentLine()) ret += line + "\n";
					continue;
				}
			}
			const trimmed = line.trim();
			if (trimmed.startsWith("#")) {
				const first = trimmed.split(" ", 1)[0];
				if (first == "#if" || first == "#ifdef" || first == "#elif") {
					if (first == "#ifdef") warn("use of #ifdef in js library.  Use #if instead.");
					if (first == "#elif") {
						const curr = showStack.pop();
						if (curr == SHOW || curr == IGNORE_ALL) {
							showStack.push(IGNORE_ALL);
							continue;
						}
					}
					const after = trimmed.substring(trimmed.indexOf(" "));
					const truthy = !!runInMacroContext(after, {
						filename,
						lineOffset: i,
						columnOffset: line.indexOf(after)
					});
					showStack.push(truthy ? SHOW : IGNORE);
				} else if (first === "#include") {
					if (showCurrentLine()) {
						let includeFile = line.slice(line.indexOf(" ") + 1);
						if (includeFile.startsWith("\"")) includeFile = includeFile.slice(1, -1);
						const absPath = findIncludeFile(includeFile, path.dirname(filename));
						if (!absPath) {
							error(`file not found: ${includeFile}`, i + 1);
							continue;
						}
						const result = preprocess(absPath);
						if (result) {
							ret += `// include: ${includeFile}\n`;
							ret += result;
							ret += `// end include: ${includeFile}\n`;
						}
					}
				} else if (first === "#else") {
					if (showStack.length == 0) error("#else without matching #if", i + 1);
					if (showStack.pop() == IGNORE) showStack.push(SHOW);
					else showStack.push(IGNORE);
				} else if (first === "#endif") {
					if (showStack.length == 0) error("#endif without matching #if", i + 1);
					showStack.pop();
				} else if (first === "#warning") {
					if (showCurrentLine()) warn(`#warning ${trimmed.substring(trimmed.indexOf(" ")).trim()}`, i + 1);
				} else if (first === "#error") {
					if (showCurrentLine()) error(`#error ${trimmed.substring(trimmed.indexOf(" ")).trim()}`, i + 1);
				} else if (first === "#preprocess") {} else error(`Unknown preprocessor directive ${first}`, i + 1);
			} else if (showCurrentLine()) {
				if (emptyLine && !line) continue;
				ret += line + "\n";
				if (!line) emptyLine = true;
				else emptyLine = false;
			}
		}
		assert(showStack.length == 0, `preprocessing error in file ${filename}, \
no matching #endif found (${showStack.length} unmatched preprocessing directives on stack)`);
		return ret;
	} finally {
		popCurrentFile();
	}
}
function isNiceIdent(ident) {
	return /^\(?[$_]+[\w$_\d ]*\)?$/.test(ident);
}
let POINTER_SIZE;
let POINTER_TYPE;
onSettingsLoaded(() => {
	POINTER_SIZE = MEMORY64 ? 8 : 4;
	const POINTER_BITS = POINTER_SIZE * 8;
	POINTER_TYPE = `u${POINTER_BITS}`;
	addToCompileTimeContext({
		LONG_TYPE: `i${POINTER_BITS}`,
		POINTER_SIZE,
		SIZE_TYPE: POINTER_TYPE
	});
});
function isPointerType(type) {
	return type.endsWith("*");
}
function makeInlineCalculation(expression, value, tempVar) {
	if (!isNiceIdent(value)) {
		expression = `${tempVar} = ${value},${expression}`;
		value = tempVar;
	}
	return `(${expression.replace(/VALUE/g, value)})`;
}
function castToBigInt(x) {
	var n = Number(x);
	if (Number.isInteger(n) && isFinite(n)) {
		if (Math.abs(n) < Number.MAX_SAFE_INTEGER) return `${x}n`;
	}
	return `BigInt(${x})`;
}
function splitI64(value) {
	if (WASM_BIGINT) return castToBigInt(value);
	return [value + ">>>0", makeInlineCalculation(asmCoercion("Math.abs(VALUE)", "double") + " >= " + asmEnsureFloat("1", "double") + " ? (VALUE > " + asmEnsureFloat("0", "double") + " ? " + asmCoercion("Math.floor((VALUE)/" + asmEnsureFloat(4294967296, "double") + ")", "double") + ">>>0 : " + asmFloatToInt(asmCoercion("Math.ceil((VALUE - +((" + asmFloatToInt("VALUE") + ")>>>0))/" + asmEnsureFloat(4294967296, "double") + ")", "double")) + ">>>0) : 0", value, "tempDouble")];
}
function indentify(text, indent) {
	if (!text || text.length > 1048576) return text;
	indent = " ".repeat(indent);
	let out = indent;
	for (let i = 0; i < text.length; ++i) {
		if (text[i] == "/" && text[i + 1] == "/") for (; i < text.length && text[i] != "\n"; ++i) out += text[i];
		if (text[i] == "/" && text[i + 1] == "*") {
			out += text[i++];
			out += text[i++];
			for (; i < text.length && !(text[i - 1] == "*" && text[i] == "/"); ++i) out += text[i];
		}
		if (text[i] == "`") {
			out += text[i++];
			for (; i < text.length && text[i] != "`"; ++i) out += text[i];
		}
		out += text[i];
		if (text[i] == "\n") out += indent;
	}
	return out;
}
function getNativeTypeSize(type) {
	switch (type) {
		case "i1":
		case "i8":
		case "u8": return 1;
		case "i16":
		case "u16": return 2;
		case "i32":
		case "u32": return 4;
		case "i64":
		case "u64": return 8;
		case "float": return 4;
		case "double": return 8;
		default:
			if (type.endsWith("*")) return POINTER_SIZE;
			if (type[0] === "i") return Number(type.slice(1)) / 8;
			return 0;
	}
}
function getHeapOffset(offset, type) {
	const sz = getNativeTypeSize(type);
	if (sz == 1) return offset;
	if (MEMORY64 == 1) return `((${offset})/${sz})`;
	const shifts = Math.log(sz) / Math.LN2;
	if (CAN_ADDRESS_2GB) return `((${offset})>>>${shifts})`;
	return `((${offset})>>${shifts})`;
}
function ensureDot(value) {
	value = value.toString();
	if (value.includes(".") || /[IN]/.test(value)) return value;
	const e = value.indexOf("e");
	if (e < 0) return value + ".0";
	return value.slice(0, e) + ".0" + value.slice(e);
}
function isNumber(x) {
	return x == parseFloat(x) || typeof x === "string" && x.match(/^-?\d+$/) || x == "NaN";
}
function asmEnsureFloat(value, type) {
	if (!isNumber(value)) return value;
	if (type === "float") {
		if (value == 0) return "Math.fround(0)";
		value = ensureDot(value);
		return `Math.fround(${value})`;
	}
	if (FLOAT_TYPES.has(type)) return ensureDot(value);
	return value;
}
function asmCoercion(value, type) {
	assert(arguments.length == 2, "asmCoercion takes exactly two arguments");
	if (type == "void") return value;
	if (FLOAT_TYPES.has(type)) {
		if (isNumber(value)) return asmEnsureFloat(value, type);
		if (type === "float") return `Math.fround(${value})`;
		return `(+(${value}))`;
	}
	return `((${value})|0)`;
}
function asmFloatToInt(x) {
	return `(~~(${x}))`;
}
function makeGetValue(ptr, pos, type) {
	assert(arguments.length == 3, "makeGetValue expects 3 arguments");
	const offset = calcFastOffset(ptr, pos);
	if (type === "i53" || type === "u53") return `readI53From${type.startsWith("u") ? "U" : "I"}64(${offset})`;
	let ret = `${getHeapForType(type)}[${getHeapOffset(offset, type)}]`;
	if (MEMORY64 && isPointerType(type)) ret = `Number(${ret})`;
	return ret;
}
/**
* @param {number} ptr The pointer. Used to find both the slab and the offset in that slab. If the pointer
*            is just an integer, then this is almost redundant, but in general the pointer type
*            may in the future include information about which slab as well. So, for now it is
*            possible to put |0| here, but if a pointer is available, that is more future-proof.
* @param {number} pos The position in that slab - the offset. Added to any offset in the pointer itself.
* @param {number} value The value to set.
* @param {string} type A string defining the type. Used to find the slab (HEAPU8, HEAP16, HEAPU32, etc.).
*             which means we should write to all slabs, ignore type differences if any on reads, etc.
* @return {string} JS code for performing the memory set operation
*/
function makeSetValue(ptr, pos, value, type) {
	var rtn = makeSetValueImpl(ptr, pos, value, type);
	if (ASSERTIONS == 2 && (type.startsWith("i") || type.startsWith("u"))) {
		const assertion = `checkInt${getBitWidth(type)}(${value})`;
		rtn += `;${assertion}`;
	}
	return rtn;
}
function makeSetValueImpl(ptr, pos, value, type) {
	if (type == "i64" && !WASM_BIGINT) return "(tempI64 = [" + splitI64(value) + "], " + makeSetValueImpl(ptr, pos, "tempI64[0]", "i32") + "," + makeSetValueImpl(ptr, getFastValue(pos, "+", getNativeTypeSize("i32")), "tempI64[1]", "i32") + ")";
	const offset = calcFastOffset(ptr, pos);
	if (type === "i53") return `writeI53ToI64(${offset}, ${value})`;
	const slab = getHeapForType(type);
	if (slab == "HEAPU64" || slab == "HEAP64") value = castToBigInt(value);
	return `${slab}[${getHeapOffset(offset, type)}] = ${value}`;
}
function makeHEAPView(which, start, end) {
	const type = {
		8: "i8",
		U8: "u8",
		16: "i16",
		U16: "u16",
		32: "i32",
		U32: "u32",
		64: "i64",
		U64: "u64",
		F32: "float",
		F64: "double"
	}[which];
	const heap = getHeapForType(type);
	start = getHeapOffset(start, type);
	end = getHeapOffset(end, type);
	return `${heap}.subarray((${start}), ${end})`;
}
function getFastValue(a, op, b) {
	assert(op == "+");
	a = a === "true" ? "1" : a === "false" ? "0" : a;
	b = b === "true" ? "1" : b === "false" ? "0" : b;
	let aNumber = null;
	let bNumber = null;
	if (typeof a === "number") {
		aNumber = a;
		a = a.toString();
	} else if (isNumber(a)) aNumber = parseFloat(a);
	if (typeof b === "number") {
		bNumber = b;
		b = b.toString();
	} else if (isNumber(b)) bNumber = parseFloat(b);
	if (aNumber !== null && bNumber !== null) return (aNumber + bNumber).toString();
	if (aNumber !== null) {
		const c = b;
		b = a;
		a = c;
		const cNumber = bNumber;
		bNumber = aNumber;
		aNumber = cNumber;
	}
	if (aNumber === 0) return b;
	else if (bNumber === 0) return a;
	if (b[0] === "-") {
		op = "-";
		b = b.slice(1);
	}
	return `(${a})${op}(${b})`;
}
function calcFastOffset(ptr, pos) {
	return getFastValue(ptr, "+", pos);
}
function getBitWidth(type) {
	if (type == "i53" || type == "u53") return 53;
	return getNativeTypeSize(type) * 8;
}
function getHeapForType(type) {
	assert(type);
	if (isPointerType(type)) type = POINTER_TYPE;
	if (WASM_BIGINT) switch (type) {
		case "i64": return "HEAP64";
		case "u64": return "HEAPU64";
	}
	switch (type) {
		case "i1":
		case "i8": return "HEAP8";
		case "u8": return "HEAPU8";
		case "i16": return "HEAP16";
		case "u16": return "HEAPU16";
		case "i32": return "HEAP32";
		case "u32": return "HEAPU32";
		case "double": return "HEAPF64";
		case "float": return "HEAPF32";
		case "i64":
		case "u64": error("use i53/u53, or avoid i64/u64 without WASM_BIGINT");
	}
	assert(false, `bad heap type: ${type}`);
}
function makeReturn64(value) {
	if (WASM_BIGINT) return castToBigInt(value);
	const pair = splitI64(value);
	return `(setTempRet0(${pair[1]}), ${pair[0]})`;
}
function makeThrow(exc) {
	if (DISABLE_EXCEPTION_CATCHING) {
		if (ASSERTIONS) {
			var assertInfo = "Exception thrown, but exception catching is not enabled. Compile with -sNO_DISABLE_EXCEPTION_CATCHING or -sEXCEPTION_CATCHING_ALLOWED=[..] to catch.";
			if (MAIN_MODULE) assertInfo += " (note: in dynamic linking, if a side module wants exceptions, the main module must be built with that support)";
			return `assert(false, '${assertInfo}');`;
		} else return "abort()";
	}
	return `throw ${exc};`;
}
function charCode(char) {
	return char.charCodeAt(0);
}
function makeDynCall(sig, funcPtr, promising = false) {
	assert(!sig.includes("j"), "Cannot specify 64-bit signatures (\"j\" in signature string) with makeDynCall!");
	assert(!(DYNCALLS && promising), "DYNCALLS cannot be used with JSPI");
	let args = [];
	for (let i = 1; i < sig.length; ++i) args.push(`a${i}`);
	args = args.join(", ");
	const needRtnConversion = MEMORY64 && sig[0] == "p";
	const needArgConversion = MEMORY64 && sig.includes("p");
	let callArgs = args;
	if (needArgConversion) {
		callArgs = [];
		for (let i = 1; i < sig.length; ++i) if (sig[i] == "p") callArgs.push(`BigInt(a${i})`);
		else callArgs.push(`a${i}`);
		callArgs = callArgs.join(", ");
	}
	if (sig.includes("p")) {
		let normalizedSig = "";
		for (let sigChr of sig) {
			if (sigChr == "p") sigChr = MEMORY64 ? "j" : "i";
			normalizedSig += sigChr;
		}
		sig = normalizedSig;
	}
	if (funcPtr === void 0) {
		warn(`
Legacy use of {{{ makeDynCall("${sig}") }}}(funcPtr, arg1, arg2, ...). \
Starting from Emscripten 2.0.2 (Aug 31st 2020), syntax for makeDynCall has changed. \
New syntax is {{{ makeDynCall("${sig}", "funcPtr") }}}(arg1, arg2, ...). \
Please update to new syntax.`);
		if (DYNCALLS) {
			if (!hasExportedSymbol(`dynCall_${sig}`)) {
				if (ASSERTIONS) return `((${args}) => abort('Internal Error! Attempted to invoke wasm function pointer with signature "${sig}", but no such functions have gotten exported!'))`;
				else return `((${args}) => {} /* a dynamic function call to signature ${sig}, but there are no exported function pointers with that signature, so this path should never be taken. Build with ASSERTIONS enabled to validate. */)`;
			}
			return `((cb, ${args}) => getDynCaller("${sig}", cb)(${callArgs}))`;
		} else return `((cb, ${args}) => getWasmTableEntry(cb)(${callArgs}))`;
	}
	if (DYNCALLS) {
		if (!hasExportedSymbol(`dynCall_${sig}`)) {
			if (ASSERTIONS) return `((${args}) => abort('Internal Error! Attempted to invoke wasm function pointer with signature "${sig}", but no such functions have gotten exported!'))`;
			else return `((${args}) => {} /* a dynamic function call to signature ${sig}, but there are no exported function pointers with that signature, so this path should never be taken. Build with ASSERTIONS enabled to validate. */)`;
		}
		const dyncall = `dynCall_${sig}`;
		if (sig.length > 1) return `((${args}) => ${dyncall}(${funcPtr}, ${callArgs}))`;
		return `(() => ${dyncall}(${funcPtr}))`;
	}
	let getWasmTableEntry = `getWasmTableEntry(${funcPtr})`;
	if (promising) getWasmTableEntry = `Asyncify.makeAsyncFunction(${getWasmTableEntry})`;
	if (needArgConversion) {
		if (needRtnConversion) {
			if (promising) return `((${args}) => ${getWasmTableEntry}.call(null, ${callArgs}).then(Number))`;
			else return `((${args}) => Number(${getWasmTableEntry}.call(null, ${callArgs})))`;
		} else return `((${args}) => ${getWasmTableEntry}.call(null, ${callArgs}))`;
	}
	return getWasmTableEntry;
}
function makeEval(code) {
	if (DYNAMIC_EXECUTION == 0) return "abort('DYNAMIC_EXECUTION=0 was set, cannot eval');";
	let ret = "";
	if (DYNAMIC_EXECUTION == 2) {
		ret += "err('Warning: DYNAMIC_EXECUTION=2 was set, but calling eval in the following location:');\n";
		ret += "err(stackTrace());\n";
	}
	ret += code;
	return ret;
}
const ATMODULES = [];
function addAtModule(code) {
	ATMODULES.push(code);
}
const ATPRERUNS = [];
function addAtPreRun(code) {
	ATPRERUNS.push(code);
}
const ATINITS = [];
function addAtInit(code) {
	ATINITS.push(code);
}
const ATPOSTCTORS = [];
function addAtPostCtor(code) {
	ATPOSTCTORS.push(code);
}
const ATMAINS = [];
function addAtPreMain(code) {
	ATMAINS.push(code);
}
const ATEXITS = [];
function addAtExit(code) {
	if (EXIT_RUNTIME) ATEXITS.push(code);
}
const ATPOSTRUNS = [];
function addAtPostRun(code) {
	ATPOSTRUNS.push(code);
}
function makeRetainedCompilerSettings() {
	const ret = {};
	for (const name of PUBLIC_SETTINGS) ret[name] = globalThis[name];
	return ret;
}
function modifyJSFunction(text, func) {
	let async_;
	let args;
	let rest;
	let oneliner = false;
	let match = text.match(/^\s*(async\s+)?function\s+([^(]*)?\s*\(([^)]*)\)/);
	if (match) {
		async_ = match[1] ?? "";
		args = match[3];
		rest = text.slice(match[0].length);
	} else {
		let match = text.match(/^\s*(var (\w+) = )?(async\s+)?\(([^)]*)\)\s+=>\s+/);
		if (match) {
			async_ = match[3] ?? "";
			args = match[4];
			rest = text.slice(match[0].length);
			rest = rest.trim();
			oneliner = rest[0] != "{";
		} else {
			match = text.match(/^\s*(async\s+)?function\(([^)]*)\)/);
			assert(match, `could not match function:\n${text}\n`);
			async_ = match[1] ?? "";
			args = match[2];
			rest = text.slice(match[0].length);
		}
	}
	let body = rest;
	if (!oneliner) {
		const bodyStart = rest.indexOf("{");
		const bodyEnd = rest.lastIndexOf("}");
		assert(bodyEnd > 0);
		body = rest.substring(bodyStart + 1, bodyEnd);
	}
	return func(args, body, async_, oneliner);
}
function runIfMainThread(text) {
	if (WASM_WORKERS || PTHREADS) return `if (${ENVIRONMENT_IS_MAIN_THREAD()}) { ${text} }`;
	else return text;
}
function runIfWorkerThread(text) {
	if (WASM_WORKERS || PTHREADS) return `if (${ENVIRONMENT_IS_WORKER_THREAD()}) { ${text} }`;
	else return "";
}
function expectToReceiveOnModule(name) {
	return INCOMING_MODULE_JS_API.has(name);
}
function isSymbolNeeded(symName) {
	if (DEFAULT_LIBRARY_FUNCS_TO_INCLUDE.includes(symName)) return true;
	if (symName.startsWith("$") && EXPORTED_RUNTIME_METHODS.has(symName.slice(1))) return true;
	return false;
}
function checkReceiving(name) {
	assert(ALL_INCOMING_MODULE_JS_API.has(name), `${name} is not part of INCOMING_MODULE_JS_API`);
}
function makeModuleReceive(localName, moduleName) {
	moduleName ||= localName;
	checkReceiving(moduleName);
	let ret = "";
	if (expectToReceiveOnModule(moduleName)) ret = `if (Module['${moduleName}']) ${localName} = Module['${moduleName}'];`;
	return ret;
}
function makeModuleReceiveExpr(name, defaultValue) {
	checkReceiving(name);
	if (expectToReceiveOnModule(name)) return `Module['${name}'] || ${defaultValue}`;
	else return `${defaultValue}`;
}
function makeModuleReceiveWithVar(localName, moduleName, defaultValue) {
	moduleName ||= localName;
	checkReceiving(moduleName);
	let ret = `var ${localName}`;
	if (defaultValue) ret += ` = ${defaultValue}`;
	ret += ";";
	if (expectToReceiveOnModule(moduleName)) addAtModule(`if (Module['${moduleName}']) ${localName} = Module['${moduleName}'];`);
	return ret;
}
function makeRemovedFSAssert(fsName) {
	assert(ASSERTIONS);
	const lower = fsName.toLowerCase();
	if (JS_LIBRARIES.includes(localFile(path.join("lib", `lib${lower}.js`)))) return "";
	return `var ${fsName} = '${fsName} is no longer included by default; build with -l${lower}.js';`;
}
function hasExportedSymbol(sym) {
	return WASM_EXPORTS.has(sym);
}
function defineI64Param(name) {
	if (WASM_BIGINT) return name;
	return `${name}_low, ${name}_high`;
}
function receiveI64ParamAsI53(name, onError, handleErrors = true) {
	var errorHandler = handleErrors ? `if (isNaN(${name})) { return ${onError}; }` : "";
	if (WASM_BIGINT) return `${name} = bigintToI53Checked(${name});${errorHandler}`;
	return `var ${name} = convertI32PairToI53Checked(${name}_low, ${name}_high);${errorHandler}`;
}
function receiveI64ParamAsI53Unchecked(name) {
	if (WASM_BIGINT) return `${name} = Number(${name});`;
	return `var ${name} = convertI32PairToI53(${name}_low, ${name}_high);`;
}
function from64(x) {
	if (!MEMORY64) return "";
	return `${x} = Number(${x});`;
}
function from64Expr(x) {
	if (!MEMORY64) return x;
	return `Number(${x})`;
}
function toIndexType(x) {
	if (MEMORY64 == 1) return castToBigInt(x);
	return x;
}
function to64(x) {
	if (!MEMORY64) return x;
	return castToBigInt(x);
}
function asyncIf(condition) {
	return condition ? "async " : "";
}
function awaitIf(condition) {
	return condition ? "await " : "";
}
function useRuntimeKeepaliveStack() {
	return !(MINIMAL_RUNTIME || EXIT_RUNTIME == 0 && PTHREADS == 0);
}
function runtimeKeepalivePush() {
	if (useRuntimeKeepaliveStack()) return "runtimeKeepalivePush();";
	else return "";
}
function runtimeKeepalivePop() {
	if (useRuntimeKeepaliveStack()) return "runtimeKeepalivePop();";
	else return "";
}
function getHeapViewOrCopy(heap, start, end) {
	const copy = `${heap}.slice(${start}, ${end})`;
	const view = `${heap}.subarray(${start}, ${end})`;
	if (!SHARED_MEMORY && !(ALLOW_MEMORY_GROWTH && GROWABLE_ARRAYBUFFERS)) return view;
	if (SHRINK_LEVEL == 2) return copy;
	if (SHARED_MEMORY) {
		if (heap.startsWith("HEAP")) return copy;
		return `${heap}.buffer instanceof ArrayBuffer ? ${view} : ${copy}`;
	}
	if (GROWABLE_ARRAYBUFFERS == 2 && heap.startsWith("HEAP")) return copy;
	return `${heap}.buffer.resizable ? ${copy} : ${view}`;
}
function getEntryFunction() {
	var entryFunction = "main";
	if (STANDALONE_WASM) {
		if (EXPECT_MAIN) entryFunction = "_start";
		else entryFunction = "_initialize";
	} else if (PROXY_TO_PTHREAD) entryFunction = "_emscripten_proxy_main";
	if (MAIN_MODULE) return `resolveGlobalSymbol('${entryFunction}').sym;`;
	return `_${entryFunction}`;
}
function ENVIRONMENT_IS_MAIN_THREAD() {
	return `(!${ENVIRONMENT_IS_WORKER_THREAD()})`;
}
function ENVIRONMENT_IS_WORKER_THREAD() {
	assert(PTHREADS || WASM_WORKERS);
	var envs = [];
	if (PTHREADS) envs.push("ENVIRONMENT_IS_PTHREAD");
	if (WASM_WORKERS) envs.push("ENVIRONMENT_IS_WASM_WORKER");
	return "(" + envs.join("||") + ")";
}
function nodeDetectionCode() {
	if (ENVIRONMENT == "node" && !ASSERTIONS) return "true";
	return "globalThis.process?.versions?.node && globalThis.process?.type != 'renderer'";
}
function nodePthreadDetection() {
	if (EXPORT_ES6) return "(await import('node:worker_threads')).workerData === 'em-pthread'";
	else return "require('node:worker_threads').workerData === 'em-pthread'";
}
function nodeWWDetection() {
	if (EXPORT_ES6) return "(await import('node:worker_threads')).workerData === 'em-ww'";
	else return "require('node:worker_threads').workerData === 'em-ww'";
}
function wasmWorkerDetection() {
	if (ASSERTIONS) return "globalThis.name?.startsWith('em-ww')";
	else return "globalThis.name == 'em-ww'";
}
function pthreadDetection() {
	if (ASSERTIONS) return "globalThis.name?.startsWith('em-pthread')";
	else return "globalThis.name == 'em-pthread'";
}
function makeExportAliases() {
	var res = "";
	for (const [alias, ex] of Object.entries(nativeAliases)) {
		if (ASSERTIONS) res += `  assert(wasmExports['${ex}'], 'alias target "${ex}" not found in wasmExports');\n`;
		res += `  globalThis['${alias}'] = wasmExports['${ex}'];\n`;
	}
	return res;
}
addToCompileTimeContext({
	ATEXITS,
	ATPRERUNS,
	ATINITS,
	ATPOSTCTORS,
	ATMAINS,
	ATPOSTRUNS,
	FOUR_GB,
	TARGET_NOT_SUPPORTED,
	WASM_PAGE_SIZE,
	ENVIRONMENT_IS_MAIN_THREAD,
	ENVIRONMENT_IS_WORKER_THREAD,
	addAtExit,
	addAtPreRun,
	addAtModule,
	addAtInit,
	addAtPostCtor,
	addAtPreMain,
	addAtPostRun,
	asyncIf,
	awaitIf,
	charCode,
	defineI64Param,
	expectToReceiveOnModule,
	from64,
	from64Expr,
	getEntryFunction,
	getHeapForType,
	getHeapOffset,
	getNativeTypeSize,
	getHeapViewOrCopy,
	hasExportedSymbol,
	isSymbolNeeded,
	makeDynCall,
	makeEval,
	makeExportAliases,
	makeGetValue,
	makeHEAPView,
	makeModuleReceive,
	makeModuleReceiveExpr,
	makeModuleReceiveWithVar,
	makeRemovedFSAssert,
	makeRetainedCompilerSettings,
	makeReturn64,
	makeSetValue,
	makeThrow,
	modifyJSFunction,
	nodeDetectionCode,
	receiveI64ParamAsI53,
	receiveI64ParamAsI53Unchecked,
	runIfMainThread,
	runIfWorkerThread,
	runtimeKeepalivePop,
	runtimeKeepalivePush,
	splitI64,
	to64,
	toIndexType,
	nodePthreadDetection,
	nodeWWDetection,
	wasmWorkerDetection,
	pthreadDetection,
	useRuntimeKeepaliveStack
});
// src/modules.mjs
/**
* @license
* Copyright 2011 The Emscripten Authors
* SPDX-License-Identifier: MIT
*/
const librarySymbols = [];
const addedLibraryItems = {};
const extraExports = /* @__PURE__ */ new Set();
const nativeAliases = {};
const systemLibdir = path.join(srcDir, "lib");
const ASYNC_VARIANTS = /* @__PURE__ */ new Map([["promise", "p"]]);
function isBeneath(childPath, parentPath) {
	const relativePath = path.relative(parentPath, childPath);
	return !relativePath.startsWith("..") && !path.isAbsolute(relativePath);
}
function calculateLibraries() {
	let libraries = [
		"libint53.js",
		"libcore.js",
		"libsigs.js",
		"libccall.js",
		"libaddfunction.js",
		"libgetvalue.js",
		"libmath.js",
		"libpath.js",
		"libstrings.js",
		"libhtml5.js",
		"libstack_trace.js",
		"libwasi.js",
		"libeventloop.js",
		"libpromise.js",
		"libsyscall_shared.js"
	];
	if (LINK_AS_CXX) {
		if (DISABLE_EXCEPTION_THROWING && !WASM_EXCEPTIONS) libraries.push("libexceptions_stub.js");
		else libraries.push("libexceptions.js");
	}
	if (!WASM_EXCEPTIONS) libraries.push("libunwind.js");
	if (!MINIMAL_RUNTIME) {
		libraries.push("libbrowser.js");
		libraries.push("libwget.js");
	}
	if (!STANDALONE_WASM) libraries.push("libtime.js");
	if (SUPPORT_BASE64_EMBEDDING || ENVIRONMENT_MAY_BE_SHELL) libraries.push("libbase64.js");
	if (AUTODEBUG) libraries.push("libautodebug.js");
	if (!WASMFS) libraries.push("libsyscall.js");
	if (MAIN_MODULE) libraries.push("libdylink.js");
	if (FILESYSTEM) {
		libraries.push("libfs_shared.js");
		if (WASMFS) libraries.push("libwasmfs.js", "libwasmfs_js_file.js", "libwasmfs_jsimpl.js", "libwasmfs_fetch.js", "libwasmfs_node.js", "libwasmfs_opfs.js");
		else {
			libraries.push("libfs.js", "libmemfs.js", "libtty.js", "libpipefs.js", "libsockfs.js", "libepoll.js");
			if (NODERAWSOCKETS) libraries.push("libsockfs_node.js");
			if (NODERAWFS) {
				libraries.push("libnodefs.js");
				libraries.push("libnoderawfs.js");
				libraries.push("libnodepath.js");
			}
		}
	}
	if (AUTO_JS_LIBRARIES) {
		libraries.push("libwebgl.js", "libhtml5_webgl.js", "libopenal.js", "libglut.js", "libxlib.js", "libegl.js", "libuuid.js", "libglew.js", "libidbstore.js", "libasync.js");
		if (USE_SDL != 2) libraries.push("libsdl.js");
	} else {
		if (ASYNCIFY) libraries.push("libasync.js");
		if (USE_SDL == 1) libraries.push("libsdl.js");
		if (USE_SDL == 2) libraries.push("libegl.js", "libwebgl.js", "libhtml5_webgl.js");
	}
	if (USE_GLFW) libraries.push("libglfw.js");
	if (LZ4) libraries.push("liblz4.js");
	if (SHARED_MEMORY) libraries.push("libatomic.js");
	if (MAX_WEBGL_VERSION >= 2) {
		libraries.push("libwebgl.js");
		libraries.push("libwebgl2.js");
	}
	if (GL_EXPLICIT_UNIFORM_LOCATION || GL_EXPLICIT_UNIFORM_BINDING) libraries.push("libc_preprocessor.js");
	if (LEGACY_GL_EMULATION) libraries.push("libglemu.js");
	if (!STRICT) libraries.push("liblegacy.js");
	if (BOOTSTRAPPING_STRUCT_INFO) libraries = [
		"libbootstrap.js",
		"libstrings.js",
		"libint53.js"
	];
	if (SUPPORT_BIG_ENDIAN) libraries.push("liblittle_endian_heap.js");
	libraries = libraries.map((filename) => path.join(systemLibdir, filename));
	libraries.push(...JS_LIBRARIES);
	libraries = [...new Set(libraries)];
	return libraries;
}
let tempDir;
function getTempDir() {
	if (!tempDir) {
		const tempRoot = os.tmpdir();
		tempDir = fs.mkdtempSync(path.join(tempRoot, "emcc-jscompiler-"));
	}
	return tempDir;
}
function preprocessFiles(filenames) {
	timer.start("preprocessFiles");
	const results = {};
	for (const filename of filenames) {
		debugLog(`pre-processing JS library: ${filename}`);
		pushCurrentFile(filename);
		try {
			results[filename] = processMacros(preprocess(filename), filename);
		} catch (e) {
			error(`error preprocessing JS library "${filename}":`);
			throw e;
		} finally {
			popCurrentFile();
		}
	}
	timer.stop("preprocessFiles");
	return results;
}
/**
* Represents a single JS library symbol, along with all its decorator
* attributes.
*/
var LibrarySymbol = class {
	name;
	value;
	asyncVariants;
	asyncVariantOf;
	asyncVariantKind;
	deps = [];
	sig;
	proxy;
	postset;
	docs;
	async;
	nothrow = false;
	noleakcheck = false;
	internal = false;
	user = false;
	i53abi = false;
	export = false;
	force = false;
	const = false;
	asm = false;
	constructor(name, value) {
		this.name = name;
		this.value = value;
	}
	isJsOnly() {
		return isJsOnlySymbol(this.name);
	}
	isAutoBody() {
		return this.async == "auto" || !!this.asyncVariants || !!this.asyncVariantOf;
	}
	isAsync() {
		return ASYNCIFY && this.async && !this.asyncVariantOf;
	}
	isAlias() {
		return !this.const && typeof this.value === "string" && this.value[0] != "=" && (LibraryManager.symbols.has(this.value) || WASM_EXPORTS.has(this.value));
	}
};
const LibraryManager = {
	library: {},
	symbols: null,
	libraryDefinitions: {},
	loaded: false,
	libraries: [],
	has(name) {
		if (!path.isAbsolute(name)) {
			if (name.startsWith("library_")) name = name.replace("library_", "lib");
			name = path.join(systemLibdir, name);
		}
		return this.libraries.includes(name);
	},
	/**
	* Populate `this.symbols` from `this.library` (where decorators are stored
	* as `<name>__<attr>` keys), grouping each defined symbol and its attributes
	* into a `LibrarySymbol` instance.
	*/
	buildSymbols() {
		timer.start("buildSymbols");
		this.symbols = /* @__PURE__ */ new Map();
		const decorators = [];
		for (const [key, value] of Object.entries(this.library)) {
			const parts = splitDecorator(key);
			if (parts) decorators.push([
				parts[0],
				parts[1].slice(2),
				value
			]);
			else this.symbols.set(key, new LibrarySymbol(key, value));
		}
		for (const [base, attr, value] of decorators) {
			const sym = this.symbols.get(base);
			if (sym) sym[attr] = value;
		}
		timer.stop("buildSymbols");
	},
	load() {
		timer.start("load");
		assert(!this.loaded);
		this.loaded = true;
		this.libraries = calculateLibraries();
		const preprocessed = preprocessFiles(this.libraries);
		timer.start("executeJS");
		for (const [filename, contents] of Object.entries(preprocessed)) this.executeJSLibraryFile(filename, contents);
		timer.stop("executeJS");
		this.buildSymbols();
		this.expandAsyncVariants();
		this.addAliasDependencies();
		timer.stop("load");
	},
	/**
	* `__async: ['auto', 'promise', ...]` lists the forms in which a function
	* waits. 'auto' is the function itself, as `__async: 'auto'`; without it
	* the function never suspends. The rest are variants, emitted only where
	* used: `foo_promise` runs the same body, returning an em_promise_t of the
	* result (NULL for a void function) on the calling thread, which can
	* always wait. Either way the body is an 'auto' body: it returns a
	* pointer-sized value or nothing, or a Promise of either, unless its
	* trailing `sync` argument forbids (see jsifier).
	*/
	expandAsyncVariants() {
		for (const sym of this.symbols.values()) {
			const forms = sym.async;
			if (!forms || typeof forms != "object") continue;
			const sig = sym.sig;
			if (!Array.isArray(forms) || !forms.length) {
				error(`JS library error: '${sym.name}__async' must be 'auto', or a non-empty array of variants`);
				continue;
			}
			if (sym.isJsOnly() || typeof sym.value !== "function" || !sig || !"vpi".includes(sig[0])) {
				error(`JS library error: async variants of '${sym.name}' require a native function with a '__sig' returning 'v', 'p' or 'i'`);
				continue;
			}
			if (forms.includes("auto")) sym.async = "auto";
			else sym.async = void 0;
			sym.asyncVariants = forms.filter((v) => v != "auto");
			for (const variant of sym.asyncVariants) {
				const rtn = ASYNC_VARIANTS.get(variant);
				const name = `${sym.name}_${variant}`;
				if (!rtn) {
					error(`JS library error: unknown async variant '${variant}' in '${sym.name}__async'`);
					continue;
				}
				if (this.symbols.has(name)) {
					error(`JS library error: '${name}' is defined explicitly, conflicting with the '${variant}' variant of '${sym.name}'`);
					continue;
				}
				const variantSym = new LibrarySymbol(name, sym.value);
				variantSym.asyncVariantOf = sym;
				variantSym.asyncVariantKind = variant;
				variantSym.sig = rtn + sig.slice(1);
				variantSym.deps = [...sym.deps];
				variantSym.proxy = sym.proxy;
				variantSym.i53abi = sym.i53abi;
				variantSym.user = sym.user;
				if (PTHREADS && sym.proxy == "sync") variantSym.deps.push(`_emscripten_run_js_on_main_thread_${variant}`);
				this.symbols.set(name, variantSym);
			}
		}
	},
	/**
	* Automatically add the target of an alias to it's dependency list.
	*/
	addAliasDependencies() {
		for (const sym of this.symbols.values()) if (sym.isAlias()) sym.deps.push(sym.value);
	},
	executeJSLibraryFile(filename, contents) {
		const userLibraryProxy = new Proxy(this.library, { set(target, prop, value) {
			target[prop] = value;
			if (!isDecorator(prop)) target[prop + "__user"] = true;
			return true;
		} });
		const isUserLibrary = !isBeneath(filename, systemLibdir);
		if (isUserLibrary) debugLog(`executing user JS library: ${filename}`);
		else debugLog(`exectuing system JS library: ${filename}`);
		let origLibrary;
		if (isUserLibrary) {
			origLibrary = this.library;
			this.library = userLibraryProxy;
		}
		pushCurrentFile(filename);
		let preprocessedName = filename.replace(/\.\w+$/, ".preprocessed$&");
		if (VERBOSE) preprocessedName = path.join(getTempDir(), path.basename(filename));
		try {
			runInMacroContext(contents, { filename: preprocessedName });
		} catch (e) {
			error(`failure to execute JS library "${filename}":`);
			if (VERBOSE) {
				fs.writeFileSync(preprocessedName, contents);
				error(`preprocessed JS saved to ${preprocessedName}`);
			} else error("use -sVERBOSE to save preprocessed JS");
			throw e;
		} finally {
			popCurrentFile();
			if (origLibrary) this.library = origLibrary;
		}
		if (VERBOSE) fs.rmSync(getTempDir(), {
			recursive: true,
			force: true
		});
	}
};
function addToLibrary(obj, options = null) {
	assert(!LibraryManager.symbols, "addToLibrary called after LibraryManager symbol creation");
	mergeInto(LibraryManager.library, obj, options);
}
const structs = {};
const defines = {};
/**
* Read JSON file containing struct and macro/define information
* that can then be used in JavaScript via macros.
*/
function loadStructInfo(filename) {
	assert(!LibraryManager.symbols, "loadStructInfo called after LibraryManager symbol creation");
	const temp = JSON.parse(readFile(filename));
	Object.assign(structs, temp.structs);
	Object.assign(defines, temp.defines);
	for (const [key, value] of Object.entries(temp.defines)) if (!key.includes(":")) {
		LibraryManager.library["$" + key] = value;
		LibraryManager.library["$" + key + "__const"] = true;
		LibraryManager.library["$" + key + "__internal"] = true;
	}
}
onSettingsLoaded(() => {
	if (!BOOTSTRAPPING_STRUCT_INFO) {
		if (MEMORY64) loadStructInfo(localFile("struct_info_generated_wasm64.json"));
		else loadStructInfo(localFile("struct_info_generated.json"));
	}
});
const C_STRUCTS = new Proxy(structs, { get(target, prop) {
	if (!(prop in target)) throw new Error(`Missing C struct ${prop}! If you just added it to struct_info.json, you need to run ./tools/gen_struct_info.py (then run a second time with --wasm64)`);
	return target[prop];
} });
const C_DEFINES = new Proxy(defines, { get(target, prop) {
	if (!(prop in target)) throw new Error(`Missing C define ${prop}! If you just added it to struct_info.json, you need to run ./tools/gen_struct_info.py (then run a second time with --wasm64)`);
	return target[prop];
} });
const cDefs = C_DEFINES;
function getUnusedLibrarySymbols() {
	const missingSyms = /* @__PURE__ */ new Set();
	for (const sym of LibraryManager.symbols.values()) if (typeof sym.value === "function" || typeof sym.value === "number") {
		if (sym.isJsOnly() && !sym.internal) {
			if (!(sym.name in addedLibraryItems)) missingSyms.add(sym.name.slice(1));
		}
	}
	return missingSyms;
}
function addMissingLibraryStubs(unusedLibSymbols) {
	let rtn = "";
	rtn += "var missingLibrarySymbols = [\n";
	for (const sym of unusedLibSymbols) rtn += `  '${sym}',\n`;
	rtn += "];\n";
	rtn += "missingLibrarySymbols.forEach(missingLibrarySymbol)\n";
	return rtn;
}
function shouldExportLibrarySymbol(name) {
	return EXPORT_ALL || EXPORTED_FUNCTIONS.has(name) || extraExports.has(name);
}
function exportSymbol(name) {
	if (MODULARIZE === "instance") return name;
	return `Module['${name}'] = ${name};`;
}
function exportRuntimeSymbols() {
	const librarySymbolSet = new Set(librarySymbols);
	function shouldExport(name) {
		if (nativeAliases[name]) return false;
		if (MODULARIZE != "instance" && name.startsWith("HEAP")) return false;
		if (librarySymbolSet.has(name) && shouldExportLibrarySymbol(name)) return false;
		return EXPORTED_RUNTIME_METHODS.has(name);
	}
	let runtimeElements = [
		"run",
		"out",
		"err",
		"callMain",
		"abort",
		"wasmExports"
	];
	if (SUPPORT_BIG_ENDIAN) runtimeElements.push("HEAP_DATA_VIEW");
	if (LOAD_SOURCE_MAP) runtimeElements.push("WasmSourceMap");
	if (STACK_OVERFLOW_CHECK) {
		runtimeElements.push("writeStackCookie");
		runtimeElements.push("checkStackCookie");
	}
	if (RETAIN_COMPILER_SETTINGS) runtimeElements.push("getCompilerSetting");
	if (RUNTIME_DEBUG) runtimeElements.push("prettyPrint");
	for (const name of EXPORTED_RUNTIME_METHODS) if (name.startsWith("dynCall_")) runtimeElements.push(name);
	let runtimeElementsSet = new Set(runtimeElements);
	for (const sym of LibraryManager.symbols.values()) if (sym.isJsOnly() && !sym.internal) {
		const jsname = sym.name.slice(1);
		assert(!runtimeElementsSet.has(jsname), "runtimeElements contains library symbol: " + sym.name);
		runtimeElements.push(jsname);
	}
	runtimeElementsSet = new Set(runtimeElements);
	for (const name of EXPORTED_RUNTIME_METHODS) if (!runtimeElementsSet.has(name)) error(`undefined exported symbol: "${name}" in EXPORTED_RUNTIME_METHODS`);
	const results = runtimeElements.filter(shouldExport).map(exportSymbol);
	if (MODULARIZE == "instance") {
		if (results.length == 0) return "";
		return "// Runtime exports\nexport { " + results.join(", ") + " };\n";
	}
	if (ASSERTIONS && !EXPORT_ALL) {
		const unusedLibSymbols = getUnusedLibrarySymbols();
		if (unusedLibSymbols.size) results.push(addMissingLibraryStubs(unusedLibSymbols));
		const unexported = [];
		for (const name of runtimeElements) if (!EXPORTED_RUNTIME_METHODS.has(name) && !shouldExportLibrarySymbol(name) && !unusedLibSymbols.has(name)) unexported.push(name);
		if (unexported.length || unusedLibSymbols.size) {
			let unexportedStubs = "var unexportedSymbols = [\n";
			for (const sym of unexported) unexportedStubs += `  '${sym}',\n`;
			unexportedStubs += "];\n";
			unexportedStubs += "unexportedSymbols.forEach(unexportedRuntimeSymbol);\n";
			results.push(unexportedStubs);
		}
	}
	results.unshift("// Begin runtime exports");
	results.push("// End runtime exports");
	return results.join("\n  ") + "\n";
}
function exportLibrarySymbols() {
	assert(MODULARIZE != "instance");
	const results = ["// Begin JS library exports"];
	for (const ident of librarySymbols) if (shouldExportLibrarySymbol(ident) && !nativeAliases[ident] && !ident.startsWith("HEAP")) results.push(exportSymbol(ident));
	results.push("// End JS library exports");
	return results.join("\n  ") + "\n";
}
function exportJSSymbols() {
	if (MODULARIZE == "instance") return exportRuntimeSymbols();
	return exportRuntimeSymbols() + "  " + exportLibrarySymbols();
}
addToCompileTimeContext({
	exportJSSymbols,
	loadStructInfo,
	LibraryManager,
	librarySymbols,
	extraExports,
	addToLibrary,
	cDefs,
	C_STRUCTS,
	C_DEFINES
});
export { extraLibraryFuncs as A, warn as B, receiveI64ParamAsI53 as C, debugLog as D, applySettings as E, onSettingsLoaded as F, warningOccured as H, printErr as I, readFile as L, isJsOnlySymbol as M, loadDefaultSettings as N, error as O, localFile as P, runInMacroContext as R, processMacros as S, addToCompileTimeContext as T, warnOnce as V, defineI64Param as _, librarySymbols as a, modifyJSFunction as b, ATEXITS as c, ATMODULES as d, ATPOSTCTORS as f, POINTER_TYPE as g, POINTER_SIZE as h, extraExports as i, isDecorator as j, errorOccured as k, ATINITS as l, ATPRERUNS as m, addedLibraryItems as n, nativeAliases as o, ATPOSTRUNS as p, cDefs as r, shouldExportLibrarySymbol as s, LibraryManager as t, ATMAINS as u, indentify as v, runIfMainThread as w, preprocess as x, makeReturn64 as y, timer as z };
