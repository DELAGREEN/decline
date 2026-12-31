import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	modelSelectionPath,
	normalizeModelSelection,
	readModelSelection,
	writeModelSelection,
} from "./model-selection";

describe("shared model selection profile", () => {
	let root: string;
	let previousDataDir: string | undefined;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "model-selection-test-"));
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
		expect(readModelSelection()).toEqual({
			lastProvider: "",
			lastModelByProvider: {},
		});
		expect(modelSelectionPath()).toBe(
			path.join(root, "settings", "model-selection.json"),
		);
	});

	it("round-trips the shared provider/model selection", () => {
		const written = writeModelSelection({
			lastProvider: " plusvibeapi ",
			lastModelByProvider: {
				plusvibeapi: "deepseek-v4.1-flash-1214",
				"openai-compatible": "",
				anthropic: "claude-3-5",
			},
		});

		expect(written).toEqual({
			lastProvider: "plusvibeapi",
			lastModelByProvider: {
				plusvibeapi: "deepseek-v4.1-flash-1214",
				anthropic: "claude-3-5",
			},
		});
		expect(readModelSelection()).toEqual(written);
		expect(JSON.parse(readFileSync(modelSelectionPath(), "utf8"))).toEqual(
			written,
		);
	});

	it("ignores malformed payloads", () => {
		expect(normalizeModelSelection(null)).toEqual({
			lastProvider: "",
			lastModelByProvider: {},
		});
		expect(normalizeModelSelection({ lastProvider: 42 })).toEqual({
			lastProvider: "",
			lastModelByProvider: {},
		});
	});
});
