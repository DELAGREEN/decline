import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	hiddenProvidersPath,
	normalizeProviderIds,
	readHiddenProviders,
	toggleHiddenProvider,
	writeHiddenProviders,
} from "./hidden-providers";

describe("hidden providers profile", () => {
	let root: string;
	let previousDataDir: string | undefined;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "hidden-providers-test-"));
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
		expect(readHiddenProviders()).toEqual([]);
		expect(hiddenProvidersPath()).toBe(
			path.join(root, "settings", "hidden-providers.json"),
		);
	});

	it("toggles a provider in the shared hidden list", () => {
		expect(toggleHiddenProvider(" plusvibeapi ", true)).toEqual([
			"plusvibeapi",
		]);
		// Idempotent while hidden.
		expect(toggleHiddenProvider("plusvibeapi", true)).toEqual(["plusvibeapi"]);
		expect(toggleHiddenProvider("plusvibeapi", false)).toEqual([]);
		expect(readHiddenProviders()).toEqual([]);
		expect(JSON.parse(readFileSync(hiddenProvidersPath(), "utf8"))).toEqual({
			providerIds: [],
		});
	});

	it("normalizes and deduplicates ids", () => {
		expect(writeHiddenProviders(["a", " a ", "", "b", 42, "a"])).toEqual([
			"a",
			"b",
		]);
		expect(normalizeProviderIds(null)).toEqual([]);
	});
});
