import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Run under `check`, not the Node-only npm consumer suite. Keep invalid TS off disk.
const filename = "test/parity-probe.ts";
const lint = spawnSync(
	"bun",
	["lint", "--no-script", "--type-aware", "--stdin", "--stdin-filename", filename, "--format", "json"],
	{
		encoding: "utf8",
		input: `import { Stats } from "node:fs";
export function probe(input: Stats | undefined) {
	let value: any = input!;
	if (Promise.resolve(value)) return value;
	Promise.resolve(value);
	return value;
}`,
	},
);
assert.equal(lint.status, 1, lint.stderr);
const { diagnostics }: { diagnostics: Array<{ code: string; severity: string }> } = JSON.parse(lint.stdout);
for (const rule of [
	"typescript(consistent-type-imports)",
	"eslint(prefer-const)",
	"typescript(no-explicit-any)",
	"typescript(no-non-null-assertion)",
	"typescript(no-misused-promises)",
	"typescript(no-floating-promises)",
]) {
	assert.ok(
		diagnostics.some(({ code, severity }) => code === rule && severity === "error"),
		`Missing ${rule}:\n${lint.stdout}`,
	);
}

const fmt = spawnSync("bun", ["fmt", "--no-script", "--stdin-filepath", filename], {
	encoding: "utf8",
	input: "export function probe(){return 'abc'}",
});
assert.equal(fmt.status, 0, fmt.stderr);
assert.equal(fmt.stdout, 'export function probe() {\n\treturn "abc";\n}\n');
