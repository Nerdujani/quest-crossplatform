#!/usr/bin/env node
import { E as applySettings, L as readFile, N as loadDefaultSettings, S as processMacros, x as preprocess } from "./modules-CuCqhehh.mjs";
import assert from "node:assert";
import { parseArgs } from "node:util";
// tools/preprocessor.mjs
const { values, positionals } = parseArgs({
	options: {
		"expand-macros": { type: "boolean" },
		help: {
			type: "boolean",
			short: "h"
		}
	},
	allowPositionals: true
});
if (values.help) {
	console.log(`\
Run JS preprocessor / macro processor on an input file

Usage: preprocessor.mjs <settings.json> <input-file> [--expand-macros]`);
	process.exit(0);
}
loadDefaultSettings();
assert(positionals.length == 2, "Script requires 2 arguments");
let settingsFile = positionals[0];
assert(settingsFile, "settings file not specified");
if (settingsFile == "-") settingsFile = 0;
const userSettings = JSON.parse(readFile(settingsFile));
applySettings(userSettings);
const inputFile = positionals[1];
let output = preprocess(inputFile);
if (values["expand-macros"]) output = processMacros(output, inputFile);
process.stdout.write(output);
export {};
