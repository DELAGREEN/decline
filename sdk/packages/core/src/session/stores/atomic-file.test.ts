import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeFileAtomicSync } from "./atomic-file";

const dirs: string[] = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "atomic-file-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("writeFileAtomicSync", () => {
	it("creates missing directories and writes the content", () => {
		const dir = tempDir();
		const path = join(dir, "nested", "messages.json");

		writeFileAtomicSync(path, '{"ok":true}\n');

		expect(readFileSync(path, "utf8")).toBe('{"ok":true}\n');
		expect(readdirSync(join(dir, "nested"))).toEqual(["messages.json"]);
	});

	it("replaces an existing file and leaves no temp files behind", () => {
		const dir = tempDir();
		const path = join(dir, "messages.json");
		writeFileSync(path, "old", "utf8");

		writeFileAtomicSync(path, "new");

		expect(readFileSync(path, "utf8")).toBe("new");
		expect(readdirSync(dir)).toEqual(["messages.json"]);
	});
});
