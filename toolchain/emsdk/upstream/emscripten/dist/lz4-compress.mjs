#!/usr/bin/env node
import { n as __toESM } from "./rolldown-runtime-CO0Nlsmt.mjs";
import * as path from "node:path";
import * as fs from "node:fs";
// tools/lz4-compress.mjs
function print(x) {
	process.stdout.write(x + "\n");
}
function printErr(x) {
	process.stderr.write(x + "\n");
}
globalThis.assert = (x, message) => {
	if (!x) throw new Error(message);
};
console.log = printErr;
const MiniLZ4 = await import("./mini-lz4-BKAYc4cx.mjs").then((m) => /* @__PURE__ */ __toESM(m.default, 1));
function readBinary(filename) {
	filename = path.normalize(filename);
	return fs.readFileSync(filename);
}
const arguments_ = process.argv.slice(2);
const input = arguments_[0];
const output = arguments_[1];
const data = new Uint8Array(readBinary(input)).buffer;
const start = Date.now();
const compressedData = MiniLZ4.compressPackage(data);
fs.writeFileSync(output, Buffer.from(compressedData["data"]));
compressedData["data"] = null;
printErr("compressed in " + (Date.now() - start) + " ms");
print(JSON.stringify(compressedData));
export {};
