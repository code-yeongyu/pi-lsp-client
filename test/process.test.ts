import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { spawnProcess } from "../src/lsp/process.js";

const tempDirectories: string[] = [];

afterEach(() => {
	for (const directory of tempDirectories.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

function readFirstLine(stream: NodeJS.ReadableStream): Promise<string> {
	return new Promise((resolve, reject) => {
		let buffer = "";

		const cleanup = () => {
			stream.off("data", onData);
			stream.off("error", onError);
			stream.off("end", onEnd);
		};

		const onData = (chunk: Buffer | string) => {
			buffer += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk;
			const newlineIndex = buffer.indexOf("\n");
			if (newlineIndex === -1) return;
			cleanup();
			resolve(buffer.slice(0, newlineIndex).trim());
		};

		const onError = (error: Error) => {
			cleanup();
			reject(error);
		};

		const onEnd = () => onError(new Error("Wrapper exited before reporting its child PID"));
		stream.on("data", onData);
		stream.on("error", onError);
		stream.on("end", onEnd);
	});
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function killPidBestEffort(pid: number): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch {
		// Already exited.
	}
}

describe("spawnProcess", () => {
	it.skipIf(process.platform === "win32")(
		"#given child process tree #when killing spawned wrapper #then descendant process exits too",
		async () => {
			// given
			const directory = mkdtempSync(join(tmpdir(), "pi-lsp-process-tree-"));
			tempDirectories.push(directory);
			const script = [
				"const { spawn } = require('node:child_process')",
				"const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })",
				"process.on('SIGTERM', () => process.exit(0))",
				"require('node:fs').writeSync(2, String(child.pid) + '\\n')",
				"setInterval(() => {}, 1000)",
			].join(";");
			const proc = spawnProcess([process.execPath, "-e", script], { cwd: directory, env: process.env });
			let childPid: number | undefined;

			try {
				const pid = Number(await readFirstLine(proc.stderr));
				if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error("Wrapper reported an invalid child PID");
				childPid = pid;
				expect(isPidAlive(childPid)).toBe(true);

				// when
				proc.kill("SIGTERM");
				await Promise.race([proc.exited, sleep(2_000)]);
				await sleep(200);

				// then
				expect(Number.isInteger(childPid)).toBe(true);
				expect(isPidAlive(childPid)).toBe(false);
			} finally {
				if (childPid !== undefined) killPidBestEffort(childPid);
				proc.kill("SIGKILL");
			}
		},
	);
});
