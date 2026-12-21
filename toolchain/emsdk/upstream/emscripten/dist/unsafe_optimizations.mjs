#!/usr/bin/env node
import { i as parse } from "./acorn-DivCK3Ps.mjs";
import { t as minify_sync } from "./main-Cjs0p6d8.mjs";
import { parseArgs } from "node:util";
import * as fs from "node:fs";
// tools/unsafe_optimizations.mjs
/** Implements a set of potentially unsafe JavaScript AST optimizations for aggressive code size optimizations.
Enabled when building with -sMINIMAL_RUNTIME=2 linker flag. */
function visitNodes(root, types, func) {
	if (types.includes(root.type)) {
		if (func(root) === false) return false;
	}
	for (const member in root) if (Array.isArray(root[member])) {
		for (const elem of root[member]) if (elem?.type) {
			if (visitNodes(elem, types, func) === false) return false;
		}
	} else if (root[member]?.type) {
		if (visitNodes(root[member], types, func) === false) return false;
	}
}
function optPassSimplifyModularizeFunction(ast) {
	visitNodes(ast, ["FunctionExpression"], (node) => {
		if (node.params.length == 1 && node.params[0].name == "Module") {
			const body = node.body.body;
			if (body[0].type == "ExpressionStatement" && body[0].expression.type == "AssignmentExpression" && body[0].expression.left.name == "Module") body.splice(0, 1);
			if (body[0].type == "VariableDeclaration" && body[0].declarations[0]?.init?.name == "Module") {
				node.params[0].name = body[0].declarations[0].id.name;
				body[0].declarations.splice(0, 1);
				if (body[0].declarations.length == 0) body.splice(0, 1);
			}
			return false;
		}
	});
}
function optPassRemoveRedundantOperatorNews(ast) {
	visitNodes(ast, ["BlockStatement", "Program"], (node) => {
		const nodeArray = node.body;
		for (let i = 0; i < nodeArray.length; ++i) {
			const n = nodeArray[i];
			if (n.type == "ExpressionStatement" && n.expression.type == "NewExpression") {
				if (n.expression.callee.name !== "Promise" && n.expression.callee.object?.name !== "WebAssembly") nodeArray.splice(i--, 1);
			}
		}
	});
	visitNodes(ast, ["SequenceExpression"], (node) => {
		const nodeArray = node.expressions;
		for (let i = 0; i < nodeArray.length; ++i) if (nodeArray[i].type == "NewExpression") nodeArray.splice(i--, 1);
	});
}
function optPassMergeEmptyVarDeclarators(ast) {
	let progress = false;
	visitNodes(ast, ["BlockStatement", "Program"], (node) => {
		const nodeArray = node.body;
		for (let i = 0; i < nodeArray.length; ++i) {
			const n = nodeArray[i];
			if (n.type != "VariableDeclaration") continue;
			for (let j = i - 1; j >= 0; --j) {
				const p = nodeArray[j];
				if (p.type == "VariableDeclaration") {
					for (let k = 0; k < n.declarations.length; ++k) if (!n.declarations[k].init) {
						if (p.kind == "const") p.kind = n.kind;
						p.declarations.push(n.declarations[k]);
						n.declarations.splice(k--, 1);
						progress = true;
					}
					if (n.declarations.length == 0) nodeArray.splice(i--, 1);
					break;
				}
			}
		}
	});
	return progress;
}
function optPassMergeVarDeclarations(ast) {
	let progress = false;
	visitNodes(ast, ["BlockStatement", "Program"], (node) => {
		const nodeArray = node.body;
		for (let i = 0; i < nodeArray.length; ++i) {
			const n = nodeArray[i];
			if (n.type != "VariableDeclaration") continue;
			for (let j = i - 1; j >= 0; --j) {
				const p = nodeArray[j];
				if (p.type == "VariableDeclaration") {
					if (p.kind == "const") p.kind = n.kind;
					p.declarations = p.declarations.concat(n.declarations);
					nodeArray.splice(i--, 1);
					progress = true;
					break;
				} else if (!["FunctionDeclaration"].includes(p.type)) break;
			}
		}
	});
	return progress;
}
function optPassMergeVarInitializationAssignments(ast) {
	function isUndefinedBeforeThisAssignment(nodeArray, i) {
		const name = nodeArray[i].expression.left.name;
		for (let j = i - 1; j >= 0; --j) {
			const n = nodeArray[j];
			if (n.type == "ExpressionStatement" && n.expression.type == "AssignmentExpression" && n.expression.left.name == name) return [null, null];
			if (n.type == "VariableDeclaration") for (let k = n.declarations.length - 1; k >= 0; --k) {
				const d = n.declarations[k];
				if (d.id.name == name) {
					if (d.init) return [null, null];
					else return [n, k];
				}
			}
		}
		return [null, null];
	}
	let progress = false;
	visitNodes(ast, ["BlockStatement", "Program"], (node) => {
		const nodeArray = node.body;
		for (let i = 1; i < nodeArray.length; ++i) {
			const n = nodeArray[i];
			if (n.type != "ExpressionStatement" || n.expression.type != "AssignmentExpression") continue;
			if (nodeArray[i - 1].type != "VariableDeclaration") continue;
			const [declaration, declarationIndex] = isUndefinedBeforeThisAssignment(nodeArray, i);
			if (!declaration) continue;
			if (nodeArray[i - 1].kind == "const") nodeArray[i - 1].kind = declaration.kind;
			const declarator = declaration.declarations[declarationIndex];
			declarator.init = n.expression.right;
			declaration.declarations.splice(declarationIndex, 1);
			nodeArray[i - 1].declarations.push(declarator);
			nodeArray.splice(i--, 1);
			progress = true;
		}
	});
	return progress;
}
function runOnJsText(js, pretty = false) {
	const ast = parse(js, { ecmaVersion: 2021 });
	optPassRemoveRedundantOperatorNews(ast);
	let progress = true;
	while (progress) {
		progress = optPassMergeVarDeclarations(ast);
		progress ||= optPassMergeVarInitializationAssignments(ast);
		progress ||= optPassMergeEmptyVarDeclarators(ast);
	}
	optPassSimplifyModularizeFunction(ast);
	const { code } = minify_sync(ast, {
		parse: { spidermonkey: true },
		compress: false,
		mangle: false,
		format: {
			wrap_func_args: false,
			beautify: pretty,
			indent_level: pretty ? 2 : 0
		}
	});
	return code;
}
function runOnFile(input, pretty = false, output = null) {
	let js = fs.readFileSync(input).toString();
	js = runOnJsText(js, pretty);
	if (output) fs.writeFileSync(output, js);
	else console.log(js);
}
let numTestFailures = 0;
function test(input, expected) {
	const observed = runOnJsText(input);
	if (observed != expected) {
		console.error(`ERROR: Input: ${input}\nobserved: ${observed}\nexpected: ${expected}\n`);
		++numTestFailures;
	} else console.log(`OK: ${input} -> ${expected}`);
}
function runTests() {
	test("var Module = function(Module) {Module = Module || {};var f = Module;}", "var Module=function(f){};");
	test("new Uint16Array(a);", "");
	test("new Uint16Array(a),new Uint16Array(a);", ";");
	test("new function(a) {new TextDecoder(a);}('utf8');", "");
	test("WebAssembly.instantiate(c.wasm,{}).then((a) => {new Int8Array(b);});", "WebAssembly.instantiate(c.wasm,{}).then(a=>{});");
	test("let x=new Uint16Array(a);", "let x=new Uint16Array(a);");
	test("new Promise();", "new Promise;");
	test("var a; var b;", "var a,b;");
	test("var a=1; var b=2;", "var a=1,b=2;");
	test("var a=1; function foo(){} var b=2;", "var a=1,b=2;function foo(){}");
	test("const a=1; var b=2;", "var a=1,b=2;");
	test("const a=1; const b=2;", "const a=1,b=2;");
	test("var a;a=1;", "var a=1;");
	test("var a = 1, b; ++a; var c;", "var a=1,b,c;++a;");
	test("const a = 1, b = 2; ++b; var c;", "var a=1,b=2,c;++b;");
	test("var d, f; f = new Uint8Array(16); var h = f.buffer; d = new Uint8Array(h);", "var f=new Uint8Array(16),h=f.buffer,d=new Uint8Array(h);");
	test("var i=new Image;i.onload=()=>{}", "var i=new Image;i.onload=()=>{};");
	test("[,];", "[,];");
	test("console?.log(\"\");", "console?.log(\"\");");
	process.exit(numTestFailures);
}
const { values: { test: testMode, pretty, output }, positionals: [input] } = parseArgs({
	options: {
		test: { type: "boolean" },
		pretty: { type: "boolean" },
		output: {
			type: "string",
			short: "o"
		}
	},
	allowPositionals: true
});
if (testMode) runTests();
else runOnFile(input, pretty, output);
export {};
