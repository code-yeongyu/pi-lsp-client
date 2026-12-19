import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Keep invalid inputs out of the TypeScript project and Bun out of the Node consumer suite.
interface Diagnostic {
	code: string;
	severity: string;
	labels: Array<{ span: { line: number } }>;
}

function lint(filename: string, input: string, expectedStatus: number): Diagnostic[] {
	const result = spawnSync(
		"bun",
		[
			"lint",
			"--no-script",
			"--type-aware",
			"--deny-warnings",
			"--stdin",
			"--stdin-filename",
			filename,
			"--format",
			"json",
		],
		{ encoding: "utf8", input, timeout: 30_000 },
	);
	assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
	return JSON.parse(result.stdout).diagnostics;
}

// One line per fixture: an unrelated failure or the same rule on another line must not count.
function reject(filename: string, fixtures: Array<[rule: string, source: string]>): void {
	const diagnostics = lint(filename, fixtures.map(([, source]) => source).join("\n"), 1);
	const missing = fixtures.filter(
		([rule], index) =>
			!diagnostics.some(
				({ code, severity, labels }) =>
					code === rule && severity === "error" && labels.some(({ span }) => span.line === index + 1),
			),
	);
	assert.deepEqual(missing, [], `Missing diagnostics in ${filename}: ${JSON.stringify(missing)}`);
}

reject("src/parity-probe.ts", [
	["eslint(sort-imports)", 'import { tmpdir, homedir } from "node:os"; export const dirs = [tmpdir, homedir];'],
	// Explicit Biome overrides: useImportType, noNonNullAssertion, useConst, noExplicitAny.
	["typescript(consistent-type-imports)", 'import { Stats } from "node:fs"; export type FileInfo = Stats;'],
	["typescript(no-non-null-assertion)", "export const unwrap = (x?: string) => x!;"],
	["eslint(prefer-const)", "export function constant() { let x = 1; return x; }"],
	["typescript(no-explicit-any)", "export type Unsafe = any;"],
	// Recommended correctness, suspicious, complexity and style checks.
	["eslint(no-unused-vars)", 'import { join } from "node:path";'],
	["eslint(no-unused-vars)", "export function unused(first: number, last: number) { return last; }"],
	["eslint(no-unused-vars)", "export function rest({ key, ...other }: { key: number }) { return other; }"],
	["eslint(no-unused-vars)", "export function caught() { try { debug(); } catch (error) { return false; } }"],
	["eslint(no-restricted-syntax)", "export function implicit() { let x; x = 1; x++; return x; }"],
	["eslint(no-restricted-syntax)", "export function assign(x: number) { return (x = x + 1); }"],
	["eslint(no-restricted-syntax)", "export function remove(o: { key?: number }) { delete o.key; }"],
	["eslint(eqeqeq)", "export const loose = (x: number) => x == 1;"],
	["eslint(no-self-compare)", "export const same = (x: number) => x === x;"],
	["eslint(use-isnan)", "export const nan = (x: number) => x === NaN;"],
	["eslint(no-dupe-keys)", "export const duplicate = { key: true, key: false };"],
	["eslint(no-sparse-arrays)", "export const sparse = [1,,3];"],
	["eslint(no-var)", "export var mutable = 1;"],
	["eslint(no-debugger)", "export function debug() { debugger; }"],
	["eslint(no-unreachable)", "export function unreachable() { return 1; debug(); }"],
	["eslint(array-callback-return)", "export const mapped = [1].map(() => {});"],
	["eslint(no-async-promise-executor)", "export const bad = new Promise(async (resolve) => { resolve(1); });"],
	["eslint(prefer-arrow-callback)", "export const arrows = [1].map(function (x) { return x; });"],
	["eslint(prefer-template)", 'export const concat = (x: number) => "x: " + x;'],
	["oxc(no-accumulating-spread)", "export const spread = [1].reduce((a, b) => [...a, b], []);"],
	["typescript(no-import-type-side-effects)", 'import { type URL } from "node:url"; export type Address = URL;'],
	["typescript(no-unsafe-function-type)", "export type Callback = Function;"],
	["typescript(no-empty-object-type)", "export type EmptyObject = {};"],
	["typescript(no-extraneous-class)", "export class Static { static value = 1; }"],
	["typescript(no-unnecessary-type-constraint)", "export type Pair<T extends unknown> = [T, T];"],
	[
		"typescript(prefer-for-of)",
		"export function loop(xs: string[]) { for (let i=0;i<xs.length;i++) console.log(xs[i]); }",
	],
	["unicorn(no-instanceof-array)", "export const array = (x: unknown) => x instanceof Array;"],
	["unicorn(no-array-for-each)", "export function visit() { [1].forEach(x => console.log(x)); }"],
	["unicorn(no-thenable)", "export const thenable = { then() {} };"],
	["unicorn(prefer-number-properties)", "export const finite = isFinite(1);"],
	["unicorn(prefer-array-flat-map)", "export const nested = [[1]].map(x => x).flat();"],
	// These fail only when type-aware lint actually runs.
	["typescript(no-misused-promises)", "export function condition() { if (Promise.resolve(true)) debug(); }"],
	["typescript(no-floating-promises)", "export function floating() { Promise.resolve(1); }"],
]);

reject("test/parity-probe.test.ts", [
	["vitest(no-focused-tests)", 'import { it, expect } from "vitest"; it.only("focused", () => expect(1).toBe(1));'],
	["vitest(no-disabled-tests)", 'it.skip("skipped", () => expect(1).toBe(1));'],
]);

// Former opt-outs: useNodejsImportProtocol, noEmptyInterface, noControlCharactersInRegex, useLiteralKeys.
assert.deepEqual(
	lint(
		"src/allowed.ts",
		String.raw`import type { Stats } from "fs";
export interface Marker {}
export const control = /\x01/;
export const size = (info: Stats) => info["size"];
export const absent = (x?: Stats) => x == null;`,
		0,
	),
	[],
);

function format(input: string) {
	return spawnSync("bun", ["fmt", "--no-script", "--stdin-filepath", "test/parity-probe.ts"], {
		encoding: "utf8",
		input,
		timeout: 30_000,
	});
}

const fmt = format("import {z} from 'z'; import {a} from 'a'; export function probe(){return 'abc'}");
assert.equal(fmt.status, 0, fmt.stderr);
assert.equal(
	fmt.stdout,
	'import { a } from "a";\nimport { z } from "z";\nexport function probe() {\n\treturn "abc";\n}\n',
);
assert.equal(format("const x = ;").status, 2, "Formatting invalid syntax must fail");

// The tab occupies three columns. The first call fits exactly at column 120.
const argument = "a".repeat(101);
assert.equal(
	format(`function f(){return call("${argument}");} function g(){return call("${argument}a");}`).stdout,
	`function f() {\n\treturn call("${argument}");\n}\nfunction g() {\n\treturn call(\n\t\t"${argument}a",\n\t);\n}\n`,
);
