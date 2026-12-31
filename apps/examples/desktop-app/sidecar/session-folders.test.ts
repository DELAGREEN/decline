import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	normalizeSessionFolders,
	readSessionFolders,
	sessionFoldersPath,
	writeSessionFolders,
} from "./session-folders";

describe("session folders profile", () => {
	let root: string;
	let previousDataDir: string | undefined;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "session-folders-test-"));
		previousDataDir = process.env.CLINE_DATA_DIR;
		process.env.CLINE_DATA_DIR = root;
	});

	afterEach(() => {
		if (previousDataDir === undefined) {
			delete process.env.CLINE_DATA_DIR;
		} else {
			process.env.CLINE_DATA_DIR = previousDataDir;
		}
		rmSync(root, { recursive: true, force: true });
	});

	it("is empty until written", () => {
		expect(readSessionFolders()).toEqual([]);
		expect(sessionFoldersPath()).toBe(
			path.join(root, "settings", "session-folders.json"),
		);
	});

	it("round-trips the shared folder list and normalizes entries", () => {
		const written = writeSessionFolders([
			{ id: " folder_work ", name: "  Work   stuff " },
			{ id: "folder_work", name: "duplicate id" },
			{ id: "", name: "no id" },
			{ id: "folder_x", name: "   " },
			"nope",
		]);

		expect(written).toEqual([{ id: "folder_work", name: "Work stuff" }]);
		expect(readSessionFolders()).toEqual([
			{ id: "folder_work", name: "Work stuff" },
		]);
		expect(JSON.parse(readFileSync(sessionFoldersPath(), "utf8"))).toEqual({
			folders: [{ id: "folder_work", name: "Work stuff" }],
		});
	});

	it("ignores malformed payloads", () => {
		expect(normalizeSessionFolders(null)).toEqual([]);
		expect(normalizeSessionFolders({ folders: [] })).toEqual([]);
		expect(writeSessionFolders("not a list")).toEqual([]);
		expect(readSessionFolders()).toEqual([]);
	});
});
